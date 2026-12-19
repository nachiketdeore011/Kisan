import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  type Payment,
  type Prisma,
  PaymentStatus,
  PaymentStatusChangeSource,
} from '../../generated/prisma/client';
import { DomainNotificationEventsService } from '../notifications/domain-notification-events.service';
import type { TransitionPaymentStatusInput } from './types/payment.types';

const ALLOWED_TRANSITIONS: Record<PaymentStatus, ReadonlyArray<PaymentStatus>> = {
  [PaymentStatus.CREATED]: [
    PaymentStatus.PENDING,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.PENDING]: [
    PaymentStatus.AUTHORIZED,
    PaymentStatus.CAPTURED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.AUTHORIZED]: [
    PaymentStatus.CAPTURED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELLED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.CAPTURED]: [PaymentStatus.PARTIALLY_REFUNDED, PaymentStatus.REFUNDED],
  [PaymentStatus.PARTIALLY_REFUNDED]: [PaymentStatus.PARTIALLY_REFUNDED, PaymentStatus.REFUNDED],
  [PaymentStatus.FAILED]: [],
  [PaymentStatus.CANCELLED]: [],
  [PaymentStatus.EXPIRED]: [],
  [PaymentStatus.REFUNDED]: [],
};

const AUTHORITATIVE_SUCCESS_SOURCES: ReadonlyArray<PaymentStatusChangeSource> = [
  PaymentStatusChangeSource.PAYMENT_GATEWAY,
  PaymentStatusChangeSource.WEBHOOK,
];

@Injectable()
export class PaymentLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly domainEvents?: DomainNotificationEventsService,
  ) {}

  isTransitionAllowed(fromStatus: PaymentStatus, toStatus: PaymentStatus): boolean {
    return ALLOWED_TRANSITIONS[fromStatus].includes(toStatus);
  }

  assertTransitionAllowed(fromStatus: PaymentStatus, toStatus: PaymentStatus): void {
    if (!this.isTransitionAllowed(fromStatus, toStatus)) {
      throw new AppException(
        `Payment status transition from ${fromStatus} to ${toStatus} is not permitted.`,
        HttpStatus.CONFLICT,
        'INVALID_PAYMENT_TRANSITION',
      );
    }
  }

  async transitionStatus(
    input: TransitionPaymentStatusInput,
    txClient?: Prisma.TransactionClient,
  ): Promise<Payment> {
    if (txClient) {
      return this.executeTransition(txClient, input);
    }

    return this.prisma.$transaction((tx) => this.executeTransition(tx, input));
  }

  private async executeTransition(
    tx: Prisma.TransactionClient,
    input: TransitionPaymentStatusInput,
  ): Promise<Payment> {
    const payment = await tx.payment.findUnique({
      where: { id: input.paymentId },
    });

    if (!payment) {
      throw new AppException(
        'Payment record was not found.',
        HttpStatus.NOT_FOUND,
        'PAYMENT_NOT_FOUND',
      );
    }

    this.assertTransitionAllowed(payment.status, input.toStatus);

    const updateData: Prisma.PaymentUpdateManyMutationInput = {
      status: input.toStatus,
    };

    if (input.toStatus === PaymentStatus.AUTHORIZED || input.toStatus === PaymentStatus.CAPTURED) {
      if (
        !input.verifiedEvidence ||
        !AUTHORITATIVE_SUCCESS_SOURCES.includes(input.verifiedEvidence.changeSource) ||
        input.verifiedEvidence.changeSource !== input.changeSource ||
        !input.verifiedEvidence.gatewayPaymentRef.trim()
      ) {
        throw new AppException(
          'Authoritative gateway verification evidence is required before marking payment authorized or captured.',
          HttpStatus.FORBIDDEN,
          'UNVERIFIED_PAYMENT_PROOF_REQUIRED',
        );
      }

      if (input.verifiedEvidence.verifiedAmountPaise !== payment.expectedAmountPaise) {
        throw new AppException(
          'Verified payment amount does not match the server-side expected order amount.',
          HttpStatus.CONFLICT,
          'PAYMENT_AMOUNT_MISMATCH',
        );
      }

      updateData.gatewayPaymentRef = input.verifiedEvidence.gatewayPaymentRef;
      if (input.verifiedEvidence.gatewayOrderRef) {
        updateData.gatewayOrderRef = input.verifiedEvidence.gatewayOrderRef;
      }

      if (input.toStatus === PaymentStatus.CAPTURED) {
        updateData.capturedAmountPaise = input.verifiedEvidence.verifiedAmountPaise;
        updateData.completedAt = new Date();
      }
    }

    if (
      input.toStatus === PaymentStatus.FAILED ||
      input.toStatus === PaymentStatus.CANCELLED ||
      input.toStatus === PaymentStatus.EXPIRED
    ) {
      updateData.failureCode = input.failureCode ?? payment.failureCode;
      updateData.safeFailureMessage = input.safeFailureMessage ?? payment.safeFailureMessage;
      updateData.completedAt = new Date();
    }

    if (
      input.toStatus === PaymentStatus.PARTIALLY_REFUNDED ||
      input.toStatus === PaymentStatus.REFUNDED
    ) {
      const delta = input.refundDeltaPaise ?? 0;
      if (!Number.isInteger(delta) || delta <= 0) {
        throw new AppException(
          'Refund amount must be a positive integer paise value.',
          HttpStatus.BAD_REQUEST,
          'INVALID_REFUND_AMOUNT',
        );
      }
      const nextRefunded = payment.refundedAmountPaise + delta;
      if (nextRefunded > payment.capturedAmountPaise) {
        throw new AppException(
          'Total refunded amount cannot exceed captured payment amount.',
          HttpStatus.CONFLICT,
          'REFUND_EXCEEDS_CAPTURED',
        );
      }
      if (
        input.toStatus === PaymentStatus.REFUNDED &&
        nextRefunded !== payment.capturedAmountPaise
      ) {
        throw new AppException(
          'Full refund status requires refunded amount to equal captured amount.',
          HttpStatus.CONFLICT,
          'REFUND_AMOUNT_INCOMPLETE',
        );
      }
      updateData.refundedAmountPaise = nextRefunded;
    }

    const updated = await tx.payment.updateMany({
      where: {
        id: payment.id,
        status: payment.status,
      },
      data: updateData,
    });

    if (updated.count !== 1) {
      throw new AppException(
        'Concurrent payment status update detected; retry the operation.',
        HttpStatus.CONFLICT,
        'PAYMENT_CONCURRENT_MODIFICATION',
      );
    }

    await tx.paymentStatusHistory.create({
      data: {
        paymentId: payment.id,
        previousStatus: payment.status,
        newStatus: input.toStatus,
        changeSource: input.changeSource,
        reason: input.reason,
        referenceIdentifier:
          input.referenceIdentifier ?? input.verifiedEvidence?.referenceIdentifier,
      },
    });

    const saved = await tx.payment.findUniqueOrThrow({ where: { id: payment.id } });
    if (this.domainEvents) {
      if (input.toStatus === PaymentStatus.CAPTURED) {
        void this.domainEvents.emitPaymentEvent({
          paymentId: saved.id,
          orderId: saved.orderId,
          eventType: 'PAYMENT_SUCCEEDED',
          amountPaise: saved.capturedAmountPaise,
        });
      } else if (input.toStatus === PaymentStatus.FAILED) {
        void this.domainEvents.emitPaymentEvent({
          paymentId: saved.id,
          orderId: saved.orderId,
          eventType: 'PAYMENT_FAILED',
          amountPaise: saved.expectedAmountPaise,
        });
      }
    }
    return saved;
  }
}
