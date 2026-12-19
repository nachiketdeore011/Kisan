import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import {
  type PaymentProvider,
  type PaymentWebhookEvent,
  PaymentWebhookEventStatus,
  type Prisma,
} from '../../../generated/prisma/client';

export interface CreateVerifiedWebhookEventInput {
  provider: PaymentProvider;
  providerEventId: string;
  eventType: string;
  processingStatus: PaymentWebhookEventStatus;
  payloadHash: string;
  sanitizedEventData: Prisma.InputJsonValue;
  verifiedAt: Date;
  maxRetries: number;
  errorCode?: string;
  safeErrorMessage?: string;
}

@Injectable()
export class PaymentWebhookRepository {
  constructor(private readonly prisma: PrismaService) {}

  runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  findById(
    eventId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PaymentWebhookEvent | null> {
    return client.paymentWebhookEvent.findUnique({
      where: { id: eventId },
    });
  }

  findByProviderEventId(
    provider: PaymentProvider,
    providerEventId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PaymentWebhookEvent | null> {
    return client.paymentWebhookEvent.findUnique({
      where: {
        provider_providerEventId: {
          provider,
          providerEventId,
        },
      },
    });
  }

  createVerifiedEvent(
    input: CreateVerifiedWebhookEventInput,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PaymentWebhookEvent> {
    return client.paymentWebhookEvent.create({
      data: {
        provider: input.provider,
        providerEventId: input.providerEventId,
        eventType: input.eventType,
        processingStatus: input.processingStatus,
        payloadHash: input.payloadHash,
        sanitizedEventData: input.sanitizedEventData,
        verifiedAt: input.verifiedAt,
        maxRetries: input.maxRetries,
        errorCode: input.errorCode ?? null,
        safeErrorMessage: input.safeErrorMessage ?? null,
      },
    });
  }

  claimEventForProcessing(
    eventId: string,
    staleLockBefore: Date,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.paymentWebhookEvent.updateMany({
      where: {
        id: eventId,
        verifiedAt: { not: null },
        OR: [
          {
            processingStatus: {
              in: [
                PaymentWebhookEventStatus.RECEIVED,
                PaymentWebhookEventStatus.VERIFIED,
                PaymentWebhookEventStatus.FAILED,
              ],
            },
          },
          {
            processingStatus: PaymentWebhookEventStatus.PROCESSING,
            lockedAt: { lt: staleLockBefore },
          },
        ],
      },
      data: {
        processingStatus: PaymentWebhookEventStatus.PROCESSING,
        lockedAt: new Date(),
      },
    });
  }

  async findAttemptForReconciliation(
    provider: PaymentProvider,
    providerPaymentId: string,
    providerOrderId: string,
    tx: Prisma.TransactionClient,
  ) {
    return tx.paymentAttempt.findFirst({
      where: {
        provider,
        OR: [{ providerPaymentRef: providerPaymentId }, { providerOrderRef: providerOrderId }],
      },
      orderBy: { attemptNumber: 'desc' },
      include: {
        payment: true,
      },
    });
  }

  markEventProcessed(
    eventId: string,
    paymentId: string,
    paymentAttemptId: string,
    tx: Prisma.TransactionClient,
  ) {
    return tx.paymentWebhookEvent.update({
      where: { id: eventId },
      data: {
        processingStatus: PaymentWebhookEventStatus.PROCESSED,
        paymentId,
        paymentAttemptId,
        processedAt: new Date(),
        lockedAt: null,
        nextRetryAt: null,
        errorCode: null,
        safeErrorMessage: null,
      },
    });
  }

  markEventFailed(
    eventId: string,
    input: {
      retryCount: number;
      nextRetryAt: Date | null;
      errorCode: string;
      safeErrorMessage: string;
      paymentId?: string | null;
      paymentAttemptId?: string | null;
    },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.paymentWebhookEvent.update({
      where: { id: eventId },
      data: {
        processingStatus: PaymentWebhookEventStatus.FAILED,
        retryCount: input.retryCount,
        nextRetryAt: input.nextRetryAt,
        lockedAt: null,
        errorCode: input.errorCode,
        safeErrorMessage: input.safeErrorMessage,
        ...(input.paymentId ? { paymentId: input.paymentId } : {}),
        ...(input.paymentAttemptId ? { paymentAttemptId: input.paymentAttemptId } : {}),
      },
    });
  }

  prepareManualRetry(
    eventId: string,
    actorUserId: string,
    reason: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.paymentWebhookEvent.updateMany({
      where: {
        id: eventId,
        processingStatus: PaymentWebhookEventStatus.FAILED,
        verifiedAt: { not: null },
      },
      data: {
        processingStatus: PaymentWebhookEventStatus.RECEIVED,
        nextRetryAt: new Date(),
        lockedAt: null,
        lastManualRetryBy: actorUserId,
        lastManualRetryReason: reason,
        lastManualRetryAt: new Date(),
      },
    });
  }

  findDueEventsForRecovery(
    limit: number,
    receivedCutoff: Date,
    staleLockBefore: Date,
    now: Date,
  ): Promise<PaymentWebhookEvent[]> {
    return this.prisma.paymentWebhookEvent.findMany({
      where: {
        verifiedAt: { not: null },
        OR: [
          {
            processingStatus: {
              in: [PaymentWebhookEventStatus.RECEIVED, PaymentWebhookEventStatus.VERIFIED],
            },
            receivedAt: { lte: receivedCutoff },
          },
          {
            processingStatus: PaymentWebhookEventStatus.FAILED,
            nextRetryAt: { lte: now },
          },
          {
            processingStatus: PaymentWebhookEventStatus.PROCESSING,
            lockedAt: { lt: staleLockBefore },
          },
        ],
      },
      orderBy: { receivedAt: 'asc' },
      take: limit,
    });
  }
}
