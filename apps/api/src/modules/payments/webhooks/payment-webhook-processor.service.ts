import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PAYMENT_WEBHOOK_BACKOFF_DELAY_MS, PAYMENT_WEBHOOK_MAX_RETRIES } from '@kisan/contracts';
import { createHash } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { AuthenticatedActor } from '../../../common/auth/actor-context';
import { AppException } from '../../../common/exceptions/app.exception';
import type { AppConfig } from '../../../config/app.config';
import {
  PaymentAttemptStatus,
  PaymentProvider,
  PaymentStatus,
  PaymentStatusChangeSource,
  type PaymentWebhookEvent,
  PaymentWebhookEventStatus,
  type Prisma,
  RoleCode,
} from '../../../generated/prisma/client';
import { StructuredLoggerService } from '../../../shared/logger/structured-logger.service';
import { PaymentLifecycleService } from '../payment-lifecycle.service';
import { PaymentRepository } from '../payment.repository';
import type {
  AdminWebhookEventResponseDto,
  RetryWebhookEventDto,
  RetryWebhookEventResponseDto,
  WebhookAckResponseDto,
} from './dto/webhook-contracts.dto';
import type { NormalizedWebhookOutcome } from './payment-webhook.interface';
import { PaymentWebhookQueueService } from './payment-webhook.queue';
import { PaymentWebhookRegistry } from './payment-webhook.registry';
import { PaymentWebhookRepository } from './payment-webhook.repository';

export const WEBHOOK_READ_PERMISSION = 'payments.webhooks.read';
export const WEBHOOK_RETRY_PERMISSION = 'payments.webhooks.retry';

const STALE_PROCESSING_LOCK_MS = 5 * 60 * 1000;
const RECEIVED_RECOVERY_DELAY_MS = 1_000;

const NON_RETRYABLE_RECONCILIATION_CODES = new Set<string>([
  'WEBHOOK_AMOUNT_MISMATCH',
  'WEBHOOK_CURRENCY_MISMATCH',
  'WEBHOOK_PROVIDER_REF_MISMATCH',
  'WEBHOOK_UNKNOWN_PAYMENT',
  'INVALID_PAYMENT_TRANSITION',
  'UNVERIFIED_PAYMENT_PROOF_REQUIRED',
  'CONFLICTING_GATEWAY_PAYMENT_REF',
  'WEBHOOK_UNSUPPORTED_EVENT_TYPE',
]);

const PROVIDER_WIRE_NAMES: Record<PaymentProvider, string> = {
  [PaymentProvider.MOCK]: 'mock',
  [PaymentProvider.RAZORPAY]: 'razorpay',
  [PaymentProvider.CASHFREE]: 'cashfree',
};

interface StoredSanitizedPayload {
  providerOrderId?: string;
  providerPaymentId?: string;
  amountPaise?: number;
  currency?: string;
  normalizedStatus?: NormalizedWebhookOutcome;
  occurredAt?: string;
  unsupported?: boolean;
}

export interface ProcessWebhookOutcome {
  claimed: boolean;
  status: PaymentWebhookEventStatus;
}

export interface IntakeWebhookResult {
  httpStatus: number;
  body: WebhookAckResponseDto;
}

@Injectable()
export class PaymentWebhookProcessorService {
  constructor(
    private readonly registry: PaymentWebhookRegistry,
    private readonly webhookRepository: PaymentWebhookRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly lifecycleService: PaymentLifecycleService,
    private readonly queueService: PaymentWebhookQueueService,
    private readonly configService: ConfigService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async handleIncomingWebhook(
    rawWireProvider: string,
    rawBody: Buffer,
    headers: IncomingHttpHeaders,
    correlationId?: string,
  ): Promise<IntakeWebhookResult> {
    const adapter = this.registry.getEnabledAdapter(rawWireProvider);

    // Signature check always executes before JSON parsing or persistence.
    adapter.verifySignature(rawBody, headers);
    const normalized = adapter.parseAndNormalize(rawBody, headers);
    const payloadHash = createHash('sha256').update(rawBody).digest('hex');

    let createdEvent: PaymentWebhookEvent;
    try {
      const initialStatus = normalized.supported
        ? PaymentWebhookEventStatus.RECEIVED
        : PaymentWebhookEventStatus.REJECTED;

      createdEvent = await this.webhookRepository.createVerifiedEvent({
        provider: normalized.provider,
        providerEventId: normalized.providerEventId,
        eventType: normalized.eventType,
        processingStatus: initialStatus,
        payloadHash,
        sanitizedEventData: normalized.sanitizedEventData as Prisma.InputJsonValue,
        verifiedAt: new Date(),
        maxRetries: PAYMENT_WEBHOOK_MAX_RETRIES,
        ...(normalized.supported
          ? {}
          : {
              errorCode: 'WEBHOOK_UNSUPPORTED_EVENT_TYPE',
              safeErrorMessage: normalized.unsupportedReason ?? 'Unsupported webhook event type',
            }),
      });
    } catch (error) {
      if (this.isUniqueConstraintViolation(error)) {
        const existing = await this.webhookRepository.findByProviderEventId(
          normalized.provider,
          normalized.providerEventId,
        );
        if (existing) {
          this.logger.logStructured('info', {
            context: 'PaymentWebhookProcessorService',
            requestId: correlationId ?? 'unknown',
            action: 'webhook_duplicate_acknowledged',
            eventId: existing.id,
            provider: existing.provider,
            providerEventId: existing.providerEventId,
            status: existing.processingStatus,
          });

          return {
            httpStatus: HttpStatus.OK,
            body: {
              received: true,
              duplicate: true,
              eventId: existing.id,
              status: existing.processingStatus,
            },
          };
        }
      }

      this.logger.logStructured('error', {
        context: 'PaymentWebhookProcessorService',
        requestId: correlationId ?? 'unknown',
        action: 'webhook_persistence_failed',
        provider: normalized.provider,
        providerEventId: normalized.providerEventId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });

      throw new AppException(
        'Webhook could not be accepted at this time',
        HttpStatus.SERVICE_UNAVAILABLE,
        'WEBHOOK_TEMPORARILY_UNAVAILABLE',
      );
    }

    if (!normalized.supported) {
      this.logger.logStructured('warn', {
        context: 'PaymentWebhookProcessorService',
        requestId: correlationId ?? 'unknown',
        action: 'webhook_unsupported_event_rejected_safely',
        eventId: createdEvent.id,
        provider: createdEvent.provider,
        providerEventId: createdEvent.providerEventId,
        eventType: createdEvent.eventType,
      });

      return {
        httpStatus: HttpStatus.ACCEPTED,
        body: {
          received: true,
          duplicate: false,
          eventId: createdEvent.id,
          status: createdEvent.processingStatus,
        },
      };
    }

    const queued = await this.queueService.enqueueEvent({
      eventId: createdEvent.id,
      correlationId,
    });

    this.logger.logStructured('info', {
      context: 'PaymentWebhookProcessorService',
      requestId: correlationId ?? 'unknown',
      action: queued ? 'webhook_verified_and_queued' : 'webhook_verified_pending_recovery',
      eventId: createdEvent.id,
      provider: createdEvent.provider,
      providerEventId: createdEvent.providerEventId,
      eventType: createdEvent.eventType,
      queued,
    });

    return {
      httpStatus: HttpStatus.ACCEPTED,
      body: {
        received: true,
        duplicate: false,
        eventId: createdEvent.id,
        status: createdEvent.processingStatus,
      },
    };
  }

  async processEventById(eventId: string, correlationId?: string): Promise<ProcessWebhookOutcome> {
    const staleLockBefore = new Date(Date.now() - STALE_PROCESSING_LOCK_MS);
    const claimResult = await this.webhookRepository.claimEventForProcessing(
      eventId,
      staleLockBefore,
    );

    if (claimResult.count !== 1) {
      const current = await this.webhookRepository.findById(eventId);
      return {
        claimed: false,
        status: current?.processingStatus ?? PaymentWebhookEventStatus.PROCESSED,
      };
    }

    const event = await this.webhookRepository.findById(eventId);
    if (!event) {
      return { claimed: false, status: PaymentWebhookEventStatus.FAILED };
    }

    if (!event.verifiedAt) {
      await this.webhookRepository.markEventFailed(event.id, {
        retryCount: event.maxRetries,
        nextRetryAt: null,
        errorCode: 'WEBHOOK_SIGNATURE_INVALID',
        safeErrorMessage: 'Unverified webhook events cannot be processed.',
      });
      return { claimed: true, status: PaymentWebhookEventStatus.FAILED };
    }

    const appCfg = this.configService.get<AppConfig>('app');
    if (appCfg?.environment === 'production' && event.provider === PaymentProvider.MOCK) {
      await this.webhookRepository.markEventFailed(event.id, {
        retryCount: event.maxRetries,
        nextRetryAt: null,
        errorCode: 'WEBHOOK_PROVIDER_NOT_FOUND',
        safeErrorMessage: 'Mock webhook events cannot be processed in production.',
      });
      return { claimed: true, status: PaymentWebhookEventStatus.FAILED };
    }

    const payload = (event.sanitizedEventData ?? {}) as StoredSanitizedPayload;
    if (
      payload.unsupported ||
      !payload.providerOrderId ||
      !payload.providerPaymentId ||
      typeof payload.amountPaise !== 'number' ||
      !payload.currency ||
      !payload.normalizedStatus
    ) {
      await this.webhookRepository.markEventFailed(event.id, {
        retryCount: event.maxRetries,
        nextRetryAt: null,
        errorCode: 'WEBHOOK_PAYLOAD_INVALID',
        safeErrorMessage: 'Stored webhook payload metadata is incomplete for reconciliation.',
      });
      return { claimed: true, status: PaymentWebhookEventStatus.FAILED };
    }

    const reconciledPayload = {
      providerOrderId: payload.providerOrderId,
      providerPaymentId: payload.providerPaymentId,
      amountPaise: payload.amountPaise,
      currency: payload.currency,
      normalizedStatus: payload.normalizedStatus,
    };

    try {
      await this.paymentRepository.runInTransaction(async (tx) => {
        const attempt = await this.webhookRepository.findAttemptForReconciliation(
          event.provider,
          reconciledPayload.providerPaymentId,
          reconciledPayload.providerOrderId,
          tx,
        );

        if (!attempt || !attempt.payment) {
          throw new AppException(
            'Matching payment attempt could not be located for webhook event.',
            HttpStatus.UNPROCESSABLE_ENTITY,
            'WEBHOOK_UNKNOWN_PAYMENT',
          );
        }

        if (attempt.provider !== event.provider || attempt.payment.provider !== event.provider) {
          throw new AppException(
            'Webhook event provider does not match stored payment provider.',
            HttpStatus.UNPROCESSABLE_ENTITY,
            'WEBHOOK_PROVIDER_REF_MISMATCH',
          );
        }

        if (
          attempt.providerOrderRef !== reconciledPayload.providerOrderId ||
          attempt.providerPaymentRef !== reconciledPayload.providerPaymentId
        ) {
          throw new AppException(
            'Webhook provider references do not match stored payment attempt.',
            HttpStatus.UNPROCESSABLE_ENTITY,
            'WEBHOOK_PROVIDER_REF_MISMATCH',
          );
        }

        await this.paymentRepository.lockPaymentRowForUpdate(attempt.paymentId, tx);

        const payment = await this.paymentRepository.findPaymentWithDetailsById(
          attempt.paymentId,
          tx,
        );
        if (!payment) {
          throw new AppException(
            'Payment record was not found during webhook reconciliation.',
            HttpStatus.UNPROCESSABLE_ENTITY,
            'WEBHOOK_UNKNOWN_PAYMENT',
          );
        }

        if (reconciledPayload.currency !== payment.currency) {
          throw new AppException(
            'Webhook event currency does not match payment currency.',
            HttpStatus.UNPROCESSABLE_ENTITY,
            'WEBHOOK_CURRENCY_MISMATCH',
          );
        }

        if (reconciledPayload.amountPaise !== payment.expectedAmountPaise) {
          throw new AppException(
            'Webhook event amount does not match expected payment amount.',
            HttpStatus.UNPROCESSABLE_ENTITY,
            'WEBHOOK_AMOUNT_MISMATCH',
          );
        }

        await this.reconcilePaymentState(
          event,
          payment.id,
          payment.paymentReference,
          payment.orderId,
          payment.status,
          payment.gatewayPaymentRef,
          payment.capturedAmountPaise,
          attempt.id,
          attempt.attemptStatus,
          reconciledPayload,
          tx,
        );

        await this.webhookRepository.markEventProcessed(event.id, payment.id, attempt.id, tx);
      });

      this.logger.logStructured('info', {
        context: 'PaymentWebhookProcessorService',
        requestId: correlationId ?? 'unknown',
        action: 'webhook_event_processed',
        eventId: event.id,
        provider: event.provider,
        providerEventId: event.providerEventId,
        eventType: event.eventType,
      });

      return { claimed: true, status: PaymentWebhookEventStatus.PROCESSED };
    } catch (error) {
      const errorCode =
        error instanceof AppException ? error.errorCode : 'WEBHOOK_PROCESSING_ERROR';
      const safeErrorMessage =
        error instanceof AppException
          ? error.message.slice(0, 300)
          : 'Transient error while reconciling payment webhook event.';
      const nextRetryCount = event.retryCount + 1;
      const isNonRetryable = NON_RETRYABLE_RECONCILIATION_CODES.has(errorCode);
      const canAutoRetry = !isNonRetryable && nextRetryCount < event.maxRetries;
      const backoffMs =
        PAYMENT_WEBHOOK_BACKOFF_DELAY_MS * Math.pow(2, Math.max(0, nextRetryCount - 1));
      const nextRetryAt = canAutoRetry ? new Date(Date.now() + backoffMs) : null;

      await this.webhookRepository.markEventFailed(event.id, {
        retryCount: nextRetryCount,
        nextRetryAt,
        errorCode,
        safeErrorMessage,
      });

      this.logger.logStructured('warn', {
        context: 'PaymentWebhookProcessorService',
        requestId: correlationId ?? 'unknown',
        action: 'webhook_event_failed',
        eventId: event.id,
        provider: event.provider,
        providerEventId: event.providerEventId,
        errorCode,
        retryCount: nextRetryCount,
        retryScheduled: canAutoRetry,
      });

      return { claimed: true, status: PaymentWebhookEventStatus.FAILED };
    }
  }

  async recoverDueEvents(
    limit = 25,
    processInlineWhenQueueUnavailable = false,
  ): Promise<{ scanned: number; queued: number; processedInline: number }> {
    const now = new Date();
    const receivedCutoff = new Date(now.getTime() - RECEIVED_RECOVERY_DELAY_MS);
    const staleLockBefore = new Date(now.getTime() - STALE_PROCESSING_LOCK_MS);

    const dueEvents = await this.webhookRepository.findDueEventsForRecovery(
      limit,
      receivedCutoff,
      staleLockBefore,
      now,
    );

    let queued = 0;
    let processedInline = 0;

    for (const event of dueEvents) {
      const enqueued = await this.queueService.enqueueEvent(
        { eventId: event.id, reason: 'durable_outbox_recovery' },
        { retrySequence: event.retryCount + 1 },
      );
      if (enqueued) {
        queued += 1;
      } else if (processInlineWhenQueueUnavailable) {
        const result = await this.processEventById(event.id, `recovery-${event.id}`);
        if (result.claimed) {
          processedInline += 1;
        }
      }
    }

    return { scanned: dueEvents.length, queued, processedInline };
  }

  async getAdminEventDetails(
    actor: AuthenticatedActor,
    eventId: string,
  ): Promise<AdminWebhookEventResponseDto> {
    if (!this.hasWebhookPermission(actor, WEBHOOK_READ_PERMISSION)) {
      throw new NotFoundException('Payment webhook event was not found.');
    }

    const event = await this.webhookRepository.findById(eventId);
    if (!event) {
      throw new NotFoundException('Payment webhook event was not found.');
    }

    return {
      eventId: event.id,
      provider: PROVIDER_WIRE_NAMES[event.provider] ?? event.provider.toLowerCase(),
      providerEventId: event.providerEventId,
      eventType: event.eventType,
      status: event.processingStatus,
      retryCount: event.retryCount,
      receivedAt: event.receivedAt.toISOString(),
      processedAt: event.processedAt ? event.processedAt.toISOString() : null,
      errorCode: event.errorCode,
    };
  }

  async requestManualRetry(
    actor: AuthenticatedActor,
    eventId: string,
    dto: RetryWebhookEventDto,
    correlationId?: string,
  ): Promise<RetryWebhookEventResponseDto> {
    if (actor.kind !== 'STAFF' || !this.hasWebhookPermission(actor, WEBHOOK_RETRY_PERMISSION)) {
      throw new AppException(
        'Staff permission payments.webhooks.retry is required.',
        HttpStatus.FORBIDDEN,
        'FORBIDDEN',
      );
    }

    const existing = await this.webhookRepository.findById(eventId);
    if (!existing) {
      throw new AppException(
        'Payment webhook event was not found.',
        HttpStatus.NOT_FOUND,
        'WEBHOOK_EVENT_NOT_FOUND',
      );
    }

    if (
      existing.processingStatus !== PaymentWebhookEventStatus.FAILED ||
      !existing.verifiedAt ||
      existing.retryCount >= existing.maxRetries
    ) {
      throw new AppException(
        `Webhook event in status ${existing.processingStatus} with retryCount ${existing.retryCount}/${existing.maxRetries} is not eligible for retry.`,
        HttpStatus.CONFLICT,
        'WEBHOOK_RETRY_NOT_ELIGIBLE',
      );
    }

    const updated = await this.webhookRepository.prepareManualRetry(
      existing.id,
      actor.userId,
      dto.reason.trim(),
    );

    if (updated.count !== 1) {
      throw new AppException(
        'Webhook event could not be queued for retry due to concurrent state modification.',
        HttpStatus.CONFLICT,
        'WEBHOOK_RETRY_NOT_ELIGIBLE',
      );
    }

    const retryQueued = await this.queueService.enqueueEvent(
      {
        eventId: existing.id,
        correlationId,
        reason: dto.reason.trim(),
      },
      { retrySequence: existing.retryCount + 100 },
    );

    this.logger.logStructured('info', {
      context: 'PaymentWebhookProcessorService',
      requestId: correlationId ?? 'unknown',
      action: 'webhook_manual_retry_requested',
      eventId: existing.id,
      actorUserId: actor.userId,
      retryQueued,
    });

    return {
      eventId: existing.id,
      status: PaymentWebhookEventStatus.RECEIVED,
      retryQueued,
    };
  }

  private async reconcilePaymentState(
    event: PaymentWebhookEvent,
    paymentId: string,
    paymentReference: string,
    orderId: string,
    paymentStatus: PaymentStatus,
    existingGatewayPaymentRef: string | null,
    capturedAmountPaise: number,
    attemptId: string,
    attemptStatus: PaymentAttemptStatus,
    payload: {
      providerOrderId: string;
      providerPaymentId: string;
      amountPaise: number;
      currency: string;
      normalizedStatus: NormalizedWebhookOutcome;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (payload.normalizedStatus === 'SUCCESS') {
      if (paymentStatus === PaymentStatus.CAPTURED) {
        if (
          existingGatewayPaymentRef === payload.providerPaymentId &&
          capturedAmountPaise === payload.amountPaise
        ) {
          // Repeated verified success event for the exact captured transaction: safe no-op.
          return;
        }
        throw new AppException(
          'Payment is already captured under a conflicting gateway transaction.',
          HttpStatus.CONFLICT,
          'CONFLICTING_GATEWAY_PAYMENT_REF',
        );
      }

      if (
        attemptStatus === PaymentAttemptStatus.INITIATED ||
        attemptStatus === PaymentAttemptStatus.PENDING ||
        attemptStatus === PaymentAttemptStatus.AUTHORIZED
      ) {
        await this.paymentRepository.updateAttempt(
          attemptId,
          [
            PaymentAttemptStatus.INITIATED,
            PaymentAttemptStatus.PENDING,
            PaymentAttemptStatus.AUTHORIZED,
          ],
          {
            attemptStatus: PaymentAttemptStatus.CAPTURED,
            completedAt: new Date(),
          },
          tx,
        );
      }

      await this.lifecycleService.transitionStatus(
        {
          paymentId,
          toStatus: PaymentStatus.CAPTURED,
          changeSource: PaymentStatusChangeSource.WEBHOOK,
          reason: `Verified webhook event ${event.providerEventId} (${event.eventType}) captured payment`,
          referenceIdentifier: event.id,
          verifiedEvidence: {
            changeSource: PaymentStatusChangeSource.WEBHOOK,
            gatewayPaymentRef: payload.providerPaymentId,
            gatewayOrderRef: payload.providerOrderId,
            verifiedAmountPaise: payload.amountPaise,
            referenceIdentifier: event.id,
          },
        },
        tx,
      );

      await this.paymentRepository.confirmOrderFromVerifiedPayment(orderId, paymentReference, tx);
      return;
    }

    if (payload.normalizedStatus === 'PENDING') {
      if (paymentStatus === PaymentStatus.CREATED) {
        if (attemptStatus === PaymentAttemptStatus.INITIATED) {
          await this.paymentRepository.updateAttempt(
            attemptId,
            [PaymentAttemptStatus.INITIATED],
            { attemptStatus: PaymentAttemptStatus.PENDING },
            tx,
          );
        }
        await this.lifecycleService.transitionStatus(
          {
            paymentId,
            toStatus: PaymentStatus.PENDING,
            changeSource: PaymentStatusChangeSource.WEBHOOK,
            reason: `Verified webhook event ${event.providerEventId} reported payment pending`,
            referenceIdentifier: event.id,
          },
          tx,
        );
        return;
      }

      if (paymentStatus === PaymentStatus.PENDING) {
        if (attemptStatus === PaymentAttemptStatus.INITIATED) {
          await this.paymentRepository.updateAttempt(
            attemptId,
            [PaymentAttemptStatus.INITIATED],
            { attemptStatus: PaymentAttemptStatus.PENDING },
            tx,
          );
        }
        return;
      }

      throw new AppException(
        `Out-of-order pending webhook ignored for payment in ${paymentStatus} status.`,
        HttpStatus.CONFLICT,
        'INVALID_PAYMENT_TRANSITION',
      );
    }

    if (payload.normalizedStatus === 'FAILED') {
      if (
        attemptStatus === PaymentAttemptStatus.INITIATED ||
        attemptStatus === PaymentAttemptStatus.PENDING ||
        attemptStatus === PaymentAttemptStatus.AUTHORIZED
      ) {
        await this.paymentRepository.updateAttempt(
          attemptId,
          [
            PaymentAttemptStatus.INITIATED,
            PaymentAttemptStatus.PENDING,
            PaymentAttemptStatus.AUTHORIZED,
          ],
          {
            attemptStatus: PaymentAttemptStatus.FAILED,
            failureCode: 'WEBHOOK_PAYMENT_FAILED',
            safeFailureMessage: 'Payment was declined or failed at the payment provider.',
            completedAt: new Date(),
          },
          tx,
        );
      }

      await this.lifecycleService.transitionStatus(
        {
          paymentId,
          toStatus: PaymentStatus.FAILED,
          changeSource: PaymentStatusChangeSource.WEBHOOK,
          reason: `Verified webhook event ${event.providerEventId} (${event.eventType}) reported failure`,
          failureCode: 'WEBHOOK_PAYMENT_FAILED',
          safeFailureMessage: 'Payment was declined or failed at the payment provider.',
          referenceIdentifier: event.id,
        },
        tx,
      );
      return;
    }

    // EXPIRED
    if (
      attemptStatus === PaymentAttemptStatus.INITIATED ||
      attemptStatus === PaymentAttemptStatus.PENDING ||
      attemptStatus === PaymentAttemptStatus.AUTHORIZED
    ) {
      await this.paymentRepository.updateAttempt(
        attemptId,
        [
          PaymentAttemptStatus.INITIATED,
          PaymentAttemptStatus.PENDING,
          PaymentAttemptStatus.AUTHORIZED,
        ],
        {
          attemptStatus: PaymentAttemptStatus.EXPIRED,
          failureCode: 'WEBHOOK_PAYMENT_EXPIRED',
          safeFailureMessage: 'Payment session expired at the payment provider.',
          completedAt: new Date(),
        },
        tx,
      );
    }

    await this.lifecycleService.transitionStatus(
      {
        paymentId,
        toStatus: PaymentStatus.EXPIRED,
        changeSource: PaymentStatusChangeSource.WEBHOOK,
        reason: `Verified webhook event ${event.providerEventId} (${event.eventType}) reported expiry`,
        failureCode: 'WEBHOOK_PAYMENT_EXPIRED',
        safeFailureMessage: 'Payment session expired at the payment provider.',
        referenceIdentifier: event.id,
      },
      tx,
    );
  }

  private hasWebhookPermission(actor: AuthenticatedActor, requiredPermission: string): boolean {
    if (actor.kind !== 'STAFF') {
      return false;
    }
    return (
      actor.roles.includes(RoleCode.MAIN_ADMIN) || actor.permissions.includes(requiredPermission)
    );
  }

  private isUniqueConstraintViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }
}
