import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { PAYMENT_REFUND_BACKOFF_DELAY_MS, PAYMENT_REFUND_MAX_RETRIES } from '@kisan/contracts';
import { randomBytes } from 'node:crypto';
import type { AuthenticatedActor } from '../../../common/auth/actor-context';
import { AppException } from '../../../common/exceptions/app.exception';
import {
  PaymentStatus,
  PaymentStatusChangeSource,
  type Refund,
  RefundAttemptStatus,
  RefundStatus,
} from '../../../generated/prisma/client';
import { StructuredLoggerService } from '../../../shared/logger/structured-logger.service';
import { CreditNoteQueueService } from '../../credit-notes/credit-note.queue';
import { PaymentGatewayResponseValidator } from '../gateway/payment-gateway-response.validator';
import type { NormalizedGatewayRefundResponse } from '../gateway/payment-gateway.interface';
import { PaymentGatewayRegistry } from '../gateway/payment-gateway.registry';
import { PaymentLifecycleService } from '../payment-lifecycle.service';
import type {
  AdminRefundListResponseDto,
  AdminRefundResponseDto,
  ApproveRefundDto,
  CreateRefundDto,
  CustomerOrderRefundsResponseDto,
  ListRefundsQueryDto,
  RejectRefundDto,
} from './dto/refund.dto';
import { RefundAccessPolicy } from './refund-access.policy';
import { REFUND_ERROR_CODES, type RefundErrorCode, RefundException } from './refund-errors';
import { RefundLifecycleService } from './refund-lifecycle.service';
import { RefundQueueService } from './refund.queue';
import { RefundRepository, type RefundWithDetails } from './refund.repository';

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const STALE_REFUND_LOCK_MS = 5 * 60 * 1000;

const NON_RETRYABLE_PROVIDER_REFUND_CODES = new Set<string>([
  REFUND_ERROR_CODES.REFUND_PROVIDER_REFERENCE_MISMATCH,
  REFUND_ERROR_CODES.REFUND_PROVIDER_AMOUNT_MISMATCH,
  REFUND_ERROR_CODES.REFUND_PROVIDER_CURRENCY_MISMATCH,
  REFUND_ERROR_CODES.REFUND_PROVIDER_STATUS_UNVERIFIED,
  REFUND_ERROR_CODES.REFUND_PROVIDER_RESPONSE_INVALID,
  REFUND_ERROR_CODES.REFUND_ORIGINAL_PAYMENT_NOT_FOUND,
]);

export interface CreateRefundResult {
  refund: AdminRefundResponseDto;
  created: boolean;
}

@Injectable()
export class RefundService {
  constructor(
    private readonly repository: RefundRepository,
    private readonly lifecycleService: RefundLifecycleService,
    private readonly accessPolicy: RefundAccessPolicy,
    private readonly paymentLifecycleService: PaymentLifecycleService,
    private readonly gatewayRegistry: PaymentGatewayRegistry,
    private readonly responseValidator: PaymentGatewayResponseValidator,
    private readonly queueService: RefundQueueService,
    private readonly logger: StructuredLoggerService,
    @Optional() private readonly creditNoteQueueService?: CreditNoteQueueService,
  ) {}

  async createRefundRequest(
    actor: AuthenticatedActor,
    orderId: string,
    rawIdempotencyKey: string | undefined,
    dto: CreateRefundDto,
    correlationId?: string,
  ): Promise<CreateRefundResult> {
    this.accessPolicy.assertCanCreateRefund(actor);
    const idempotencyKey = this.validateIdempotencyKey(rawIdempotencyKey);
    const currency = dto.currency ?? 'INR';
    const normalizedReason = dto.reason.trim();
    const normalizedNote = dto.note?.trim() || null;

    if (currency !== 'INR') {
      throw new RefundException(
        HttpStatus.BAD_REQUEST,
        REFUND_ERROR_CODES.REFUND_CURRENCY_UNSUPPORTED,
        'Requested refund currency is not supported',
        [
          {
            field: 'currency',
            code: 'UNSUPPORTED_CURRENCY',
            message: 'Only INR currency is supported',
          },
        ],
      );
    }

    try {
      const outcome = await this.repository.runInTransaction(async (tx) => {
        const order = await this.repository.findOrderWithPayments(orderId, tx);
        if (!order) {
          throw new RefundException(
            HttpStatus.NOT_FOUND,
            REFUND_ERROR_CODES.REFUND_ORDER_NOT_FOUND,
            'Order was not found',
          );
        }

        const primaryPayment =
          order.payments.find(
            (p) =>
              p.status === PaymentStatus.CAPTURED ||
              p.status === PaymentStatus.PARTIALLY_REFUNDED ||
              p.status === PaymentStatus.REFUNDED,
          ) ?? order.payments[0];

        if (!primaryPayment) {
          throw new RefundException(
            HttpStatus.NOT_FOUND,
            REFUND_ERROR_CODES.REFUND_PAYMENT_NOT_FOUND,
            'No payment record exists for this order',
          );
        }

        await this.repository.lockPaymentRowForUpdate(primaryPayment.id, tx);

        const existingByKey = await this.repository.findRefundWithDetailsByIdempotencyKey(
          idempotencyKey,
          tx,
        );
        if (existingByKey) {
          this.assertIdempotencyMatches(
            existingByKey,
            order.id,
            dto.amountPaise,
            currency,
            normalizedReason,
            normalizedNote,
          );
          return { refund: existingByKey, created: false };
        }

        const lockedPayment = await this.repository.findPaymentByIdForRefund(primaryPayment.id, tx);
        if (!lockedPayment) {
          throw new RefundException(
            HttpStatus.NOT_FOUND,
            REFUND_ERROR_CODES.REFUND_PAYMENT_NOT_FOUND,
            'Associated payment was not found',
          );
        }

        if (lockedPayment.status === PaymentStatus.REFUNDED) {
          throw new RefundException(
            HttpStatus.CONFLICT,
            REFUND_ERROR_CODES.REFUND_PAYMENT_ALREADY_FULLY_REFUNDED,
            'No refundable balance remains for this payment',
          );
        }

        if (
          lockedPayment.status !== PaymentStatus.CAPTURED &&
          lockedPayment.status !== PaymentStatus.PARTIALLY_REFUNDED
        ) {
          throw new RefundException(
            HttpStatus.CONFLICT,
            REFUND_ERROR_CODES.REFUND_PAYMENT_NOT_ELIGIBLE,
            'The original payment is not eligible for a refund',
          );
        }

        if (dto.amountPaise > lockedPayment.capturedAmountPaise) {
          throw new RefundException(
            HttpStatus.CONFLICT,
            REFUND_ERROR_CODES.REFUND_AMOUNT_EXCEEDS_CAPTURED_AMOUNT,
            'Requested amount exceeds the original captured payment amount',
          );
        }

        const unrefundedAmount =
          lockedPayment.capturedAmountPaise - lockedPayment.refundedAmountPaise;
        if (unrefundedAmount <= 0) {
          throw new RefundException(
            HttpStatus.CONFLICT,
            REFUND_ERROR_CODES.REFUND_PAYMENT_ALREADY_FULLY_REFUNDED,
            'No refundable balance remains for this payment',
          );
        }

        const equivalentActive = await this.repository.findDuplicateActiveRefund(
          lockedPayment.id,
          dto.amountPaise,
          normalizedReason,
          tx,
        );
        if (equivalentActive) {
          throw new RefundException(
            HttpStatus.CONFLICT,
            REFUND_ERROR_CODES.REFUND_DUPLICATE_REQUEST,
            'An equivalent active refund request already exists',
          );
        }

        const availableBalancePaise =
          lockedPayment.capturedAmountPaise -
          lockedPayment.refundedAmountPaise -
          lockedPayment.reservedRefundPaise;

        if (dto.amountPaise > availableBalancePaise) {
          throw new RefundException(
            HttpStatus.CONFLICT,
            REFUND_ERROR_CODES.REFUND_INSUFFICIENT_REMAINING_BALANCE,
            'The requested amount exceeds the remaining refundable balance',
            [
              {
                field: 'amountPaise',
                code: 'INSUFFICIENT_BALANCE',
                message: 'The requested refund cannot be accommodated',
                availableAmountPaise: availableBalancePaise,
              },
            ],
          );
        }

        const reserveResult = await this.repository.reservePaymentBalance(
          lockedPayment.id,
          lockedPayment.reservedRefundPaise,
          lockedPayment.refundedAmountPaise,
          dto.amountPaise,
          tx,
        );
        if (reserveResult.count !== 1) {
          throw new RefundException(
            HttpStatus.CONFLICT,
            REFUND_ERROR_CODES.REFUND_BALANCE_CHANGED,
            'Concurrent refund activity changed the available balance',
          );
        }

        const issuedInvoice = await tx.invoice.findFirst({
          where: { orderId: order.id, status: 'ISSUED' },
          select: { id: true },
        });

        const created = await tx.refund.create({
          data: {
            refundReference: `RFND-${randomBytes(8).toString('hex').toUpperCase()}`,
            idempotencyKey,
            orderId: order.id,
            paymentId: lockedPayment.id,
            originalInvoiceId: issuedInvoice?.id ?? null,
            provider: lockedPayment.provider,
            amountPaise: dto.amountPaise,
            currency,
            status: RefundStatus.PENDING_APPROVAL,
            reason: normalizedReason,
            internalNote: normalizedNote,
            createdByUserId: actor.kind === 'STAFF' ? actor.userId : '',
            maxRetries: PAYMENT_REFUND_MAX_RETRIES,
          },
        });

        await this.lifecycleService.recordTransition(
          {
            refundId: created.id,
            previousStatus: null,
            newStatus: RefundStatus.PENDING_APPROVAL,
            changeSource: PaymentStatusChangeSource.BACKEND,
            actorUserId: actor.kind === 'STAFF' ? actor.userId : undefined,
            reason: 'Refund request submitted for MAIN_ADMIN approval',
            referenceIdentifier: correlationId,
          },
          tx,
        );

        const loaded = await this.repository.findRefundWithDetailsById(created.id, tx);
        if (!loaded) {
          throw new RefundException(
            HttpStatus.INTERNAL_SERVER_ERROR,
            REFUND_ERROR_CODES.INTERNAL_SERVER_ERROR,
            'Failed to load created refund record',
          );
        }

        return { refund: loaded, created: true };
      });

      this.logger.logStructured('info', {
        context: 'RefundService',
        requestId: correlationId ?? 'unknown',
        action: outcome.created ? 'refund_request_created' : 'refund_idempotent_replay',
        refundId: outcome.refund.id,
        refundReference: outcome.refund.refundReference,
        orderId: outcome.refund.orderId,
        paymentId: outcome.refund.paymentId,
        amountPaise: outcome.refund.amountPaise,
        status: outcome.refund.status,
      });

      return {
        refund: this.toAdminResponseDto(outcome.refund),
        created: outcome.created,
      };
    } catch (error) {
      if (this.isUniqueConstraintViolation(error)) {
        const winner = await this.repository.findRefundWithDetailsByIdempotencyKey(idempotencyKey);
        if (winner) {
          this.assertIdempotencyMatches(
            winner,
            orderId,
            dto.amountPaise,
            currency,
            normalizedReason,
            normalizedNote,
          );
          return {
            refund: this.toAdminResponseDto(winner),
            created: false,
          };
        }
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_CONCURRENT_MODIFICATION,
          'Concurrent refund request prevented safe creation',
        );
      }

      throw error;
    }
  }

  async approveRefund(
    actor: AuthenticatedActor,
    refundId: string,
    dto: ApproveRefundDto,
    correlationId?: string,
  ): Promise<AdminRefundResponseDto> {
    const isMainAdmin = this.accessPolicy.assertHasApprovePermission(actor);

    const approvalReason = dto.reason.trim();

    const approvedRefund = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockRefundRowForUpdate(refundId, tx);

      const refund = await this.repository.findRefundWithDetailsById(refundId, tx);
      if (!isMainAdmin) {
        if (refund && actor.kind === 'STAFF' && refund.createdByUserId === actor.userId) {
          throw new RefundException(
            HttpStatus.FORBIDDEN,
            REFUND_ERROR_CODES.REFUND_SELF_APPROVAL_NOT_ALLOWED,
            'Self-approval of a refund request is not permitted without MAIN_ADMIN',
          );
        }
        throw new RefundException(
          HttpStatus.FORBIDDEN,
          REFUND_ERROR_CODES.REFUND_MAIN_ADMIN_REQUIRED,
          'Only the main administrator can approve refund requests',
        );
      }

      if (!refund) {
        throw new RefundException(
          HttpStatus.NOT_FOUND,
          REFUND_ERROR_CODES.REFUND_NOT_FOUND,
          'Refund was not found',
        );
      }

      const actorUserId = actor.kind === 'STAFF' ? actor.userId : '';
      this.lifecycleService.assertPendingApprovalForApprove(refund, actorUserId, approvalReason);

      await this.repository.lockPaymentRowForUpdate(refund.paymentId, tx);
      const payment = await this.repository.getPaymentStatusSnapshot(refund.paymentId, tx);
      if (!payment) {
        throw new RefundException(
          HttpStatus.NOT_FOUND,
          REFUND_ERROR_CODES.REFUND_NOT_FOUND,
          'Associated payment for refund could not be resolved',
        );
      }

      if (
        payment.status !== PaymentStatus.CAPTURED &&
        payment.status !== PaymentStatus.PARTIALLY_REFUNDED
      ) {
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_INSUFFICIENT_REMAINING_BALANCE,
          'Original payment no longer has refundable balance',
        );
      }

      if (payment.reservedRefundPaise < refund.amountPaise) {
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_BALANCE_CHANGED,
          'Refundable balance changed before approval',
        );
      }

      if (payment.refundedAmountPaise + payment.reservedRefundPaise > payment.capturedAmountPaise) {
        const availableAmountPaise = Math.max(
          0,
          payment.capturedAmountPaise - payment.refundedAmountPaise,
        );
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_INSUFFICIENT_REMAINING_BALANCE,
          'Approved refund amount exceeds remaining refundable balance',
          [
            {
              field: 'amountPaise',
              code: 'INSUFFICIENT_BALANCE',
              message: 'The requested refund cannot be accommodated',
              availableAmountPaise,
            },
          ],
        );
      }

      const updateResult = await this.repository.approveRefundConditionally(
        refund.id,
        actorUserId,
        approvalReason,
        tx,
      );
      if (updateResult.count !== 1) {
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_APPROVAL_CONFLICT,
          'Another operation modified this refund before approval',
        );
      }

      await this.lifecycleService.recordTransition(
        {
          refundId: refund.id,
          previousStatus: RefundStatus.PENDING_APPROVAL,
          newStatus: RefundStatus.APPROVED,
          changeSource: PaymentStatusChangeSource.ADMINISTRATOR,
          actorUserId,
          reason: approvalReason,
          referenceIdentifier: correlationId,
        },
        tx,
      );

      const reloaded = await this.repository.findRefundWithDetailsById(refund.id, tx);
      if (!reloaded) {
        throw new RefundException(
          HttpStatus.SERVICE_UNAVAILABLE,
          REFUND_ERROR_CODES.REFUND_PROCESSING_UNAVAILABLE,
          'Approved refund could not be durably loaded',
        );
      }
      return reloaded;
    });

    const enqueued = await this.queueService.enqueueRefund({
      refundId: approvedRefund.id,
      correlationId,
      reason: approvalReason,
    });

    this.logger.logStructured('info', {
      context: 'RefundService',
      requestId: correlationId ?? 'unknown',
      action: enqueued ? 'refund_approved_and_queued' : 'refund_approved_pending_recovery',
      refundId: approvedRefund.id,
      refundReference: approvedRefund.refundReference,
      approvedByUserId: actor.kind === 'STAFF' ? actor.userId : undefined,
      enqueued,
    });

    return this.toAdminResponseDto(approvedRefund);
  }

  async rejectRefund(
    actor: AuthenticatedActor,
    refundId: string,
    dto: RejectRefundDto,
    correlationId?: string,
  ): Promise<AdminRefundResponseDto> {
    this.accessPolicy.assertCanApproveOrRejectRefund(actor);

    const rejectionReason = dto.reason.trim();

    const rejectedRefund = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockRefundRowForUpdate(refundId, tx);

      const refund = await this.repository.findRefundWithDetailsById(refundId, tx);
      if (!refund) {
        throw new RefundException(
          HttpStatus.NOT_FOUND,
          REFUND_ERROR_CODES.REFUND_NOT_FOUND,
          'Refund was not found',
        );
      }

      this.lifecycleService.assertPendingApprovalForReject(refund);

      await this.repository.lockPaymentRowForUpdate(refund.paymentId, tx);

      const actorUserId = actor.kind === 'STAFF' ? actor.userId : '';
      const rejectResult = await this.repository.rejectRefundConditionally(
        refund.id,
        actorUserId,
        rejectionReason,
        tx,
      );
      if (rejectResult.count !== 1) {
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_REJECTION_CONFLICT,
          'Another operation changed this refund before rejection',
        );
      }

      const releaseResult = await this.repository.releaseReservedPaymentBalance(
        refund.paymentId,
        refund.amountPaise,
        tx,
      );
      if (releaseResult.count !== 1) {
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_CONCURRENT_MODIFICATION,
          'Concurrent transaction prevented releasing reserved refund balance',
        );
      }

      await this.lifecycleService.recordTransition(
        {
          refundId: refund.id,
          previousStatus: RefundStatus.PENDING_APPROVAL,
          newStatus: RefundStatus.REJECTED,
          changeSource: PaymentStatusChangeSource.ADMINISTRATOR,
          actorUserId,
          reason: rejectionReason,
          referenceIdentifier: correlationId,
        },
        tx,
      );

      const reloaded = await this.repository.findRefundWithDetailsById(refund.id, tx);
      if (!reloaded) {
        throw new RefundException(
          HttpStatus.INTERNAL_SERVER_ERROR,
          REFUND_ERROR_CODES.INTERNAL_SERVER_ERROR,
          'Failed to reload rejected refund',
        );
      }
      return reloaded;
    });

    this.logger.logStructured('info', {
      context: 'RefundService',
      requestId: correlationId ?? 'unknown',
      action: 'refund_rejected_and_balance_released',
      refundId: rejectedRefund.id,
      refundReference: rejectedRefund.refundReference,
      rejectedByUserId: actor.kind === 'STAFF' ? actor.userId : undefined,
    });

    return this.toAdminResponseDto(rejectedRefund);
  }

  async getAdminRefundById(
    actor: AuthenticatedActor,
    refundId: string,
  ): Promise<AdminRefundResponseDto> {
    this.accessPolicy.assertCanReadAdminRefunds(actor);

    const refund = await this.repository.findRefundWithDetailsById(refundId);
    if (!refund) {
      throw new RefundException(
        HttpStatus.NOT_FOUND,
        REFUND_ERROR_CODES.REFUND_NOT_FOUND,
        'Refund was not found',
      );
    }

    return this.toAdminResponseDto(refund);
  }

  async listAdminRefunds(
    actor: AuthenticatedActor,
    query: ListRefundsQueryDto,
  ): Promise<AdminRefundListResponseDto> {
    this.accessPolicy.assertCanReadAdminRefunds(actor);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const fromDate = query.fromDate ? new Date(query.fromDate) : undefined;
    const toDate = query.toDate ? new Date(query.toDate) : undefined;

    if (fromDate && Number.isNaN(fromDate.getTime())) {
      throw new RefundException(
        HttpStatus.BAD_REQUEST,
        REFUND_ERROR_CODES.REFUND_QUERY_INVALID,
        'Start date is invalid',
        [
          {
            field: 'fromDate',
            code: 'INVALID_DATE',
            message: 'fromDate must be a valid ISO 8601 date',
          },
        ],
      );
    }

    if (toDate && Number.isNaN(toDate.getTime())) {
      throw new RefundException(
        HttpStatus.BAD_REQUEST,
        REFUND_ERROR_CODES.REFUND_QUERY_INVALID,
        'End date is invalid',
        [
          {
            field: 'toDate',
            code: 'INVALID_DATE',
            message: 'toDate must be a valid ISO 8601 date',
          },
        ],
      );
    }

    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new RefundException(
        HttpStatus.BAD_REQUEST,
        REFUND_ERROR_CODES.REFUND_QUERY_INVALID,
        'Start date must not be later than end date',
        [
          {
            field: 'fromDate',
            code: 'INVALID_DATE_RANGE',
            message: 'fromDate must be earlier than or equal to toDate',
          },
        ],
      );
    }

    const { items, total } = await this.repository.listAdminRefunds({
      page,
      limit,
      status: query.status,
      orderId: query.orderId,
      paymentId: query.paymentId,
      fromDate,
      toDate,
    });

    return {
      items: items.map((item) => this.toAdminResponseDto(item)),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getCustomerOrderRefunds(
    actor: AuthenticatedActor,
    orderId: string,
  ): Promise<CustomerOrderRefundsResponseDto> {
    const order = await this.repository.findOrderWithPayments(orderId);
    this.accessPolicy.assertCustomerOwnsOrderOrNotFound(actor, order);

    const refunds = await this.repository.listRefundsForOrder(order.id);
    return {
      orderId: order.id,
      refunds: refunds.map((item) => this.toCustomerRefundItemDto(item)),
    };
  }

  /**
   * Executes background provider refund processing & settlement cleanly across short transactions.
   */
  async processApprovedRefund(
    refundId: string,
    correlationId?: string,
  ): Promise<{ claimed: boolean; status: RefundStatus }> {
    const staleLockBefore = new Date(Date.now() - STALE_REFUND_LOCK_MS);

    const claimed = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockRefundRowForUpdate(refundId, tx);

      const claimRes = await this.repository.claimRefundForProcessing(
        refundId,
        staleLockBefore,
        tx,
      );
      if (claimRes.count !== 1) {
        return null;
      }

      const refund = await this.repository.findRefundWithDetailsById(refundId, tx);
      if (!refund) {
        return null;
      }

      const nextAttemptNum =
        refund.attempts.reduce((max, item) => Math.max(max, item.attemptNumber), 0) + 1;

      const attempt = await tx.refundAttempt.create({
        data: {
          refundId: refund.id,
          attemptNumber: nextAttemptNum,
          provider: refund.provider,
          attemptStatus: RefundAttemptStatus.INITIATED,
          requestedAmountPaise: refund.amountPaise,
          currency: refund.currency,
        },
      });

      return { refund, attempt };
    });

    if (!claimed) {
      const current = await this.repository.findRefundWithDetailsById(refundId);
      return {
        claimed: false,
        status: current?.status ?? RefundStatus.PROCESSED,
      };
    }

    const { refund, attempt } = claimed;
    const originalTxRef = refund.payment.gatewayPaymentRef;
    if (!originalTxRef) {
      await this.recordProcessingFailure(
        refund,
        attempt.id,
        REFUND_ERROR_CODES.REFUND_ORIGINAL_PAYMENT_NOT_FOUND,
        'Original payment transaction reference is missing',
        false,
        correlationId,
      );
      return { claimed: true, status: RefundStatus.FAILED };
    }

    let normalized: NormalizedGatewayRefundResponse;
    try {
      const gateway = this.gatewayRegistry.assertProviderPermittedAndAvailable(refund.provider);
      const rawResponse = await gateway.initiateRefund({
        internalRefundId: refund.id,
        refundReference: refund.refundReference,
        refundAttemptId: attempt.id,
        attemptNumber: attempt.attemptNumber,
        internalPaymentId: refund.paymentId,
        originalProviderTransactionRef: originalTxRef,
        originalProviderOrderRef: refund.payment.gatewayOrderRef,
        amountPaise: refund.amountPaise,
        currency: 'INR',
        idempotencyKey: refund.idempotencyKey,
      });

      normalized = this.responseValidator.validateRefundResponse(rawResponse, {
        expectedProvider: refund.provider,
        expectedAmountPaise: refund.amountPaise,
        expectedCurrency: refund.currency,
        expectedOriginalTransactionRef: originalTxRef,
      });
    } catch (error) {
      const mapped = this.mapGatewayRefundError(error);
      const isRetryable = !NON_RETRYABLE_PROVIDER_REFUND_CODES.has(mapped.code);
      await this.recordProcessingFailure(
        refund,
        attempt.id,
        mapped.code,
        mapped.message,
        isRetryable,
        correlationId,
      );
      return { claimed: true, status: RefundStatus.FAILED };
    }

    if (normalized.normalizedStatus === 'PENDING') {
      const nextRetryCount = refund.retryCount + 1;
      const canRetry = nextRetryCount < refund.maxRetries;
      const delayMs = PAYMENT_REFUND_BACKOFF_DELAY_MS * Math.pow(2, refund.retryCount);

      await this.repository.runInTransaction(async (tx) => {
        await this.repository.updateAttempt(
          attempt.id,
          [RefundAttemptStatus.INITIATED],
          {
            attemptStatus: RefundAttemptStatus.PENDING,
            providerRefundRef: normalized.providerRefundRef,
            safeMetadata: {
              normalizedStatus: normalized.normalizedStatus,
              ...(normalized.providerTimestamp
                ? { providerTimestamp: normalized.providerTimestamp }
                : {}),
            },
          },
          tx,
        );

        await this.repository.markRefundPendingOrRetryable(
          refund.id,
          {
            status: RefundStatus.APPROVED,
            retryCount: nextRetryCount,
            nextRetryAt: canRetry ? new Date(Date.now() + delayMs) : null,
            errorCode: null,
            safeFailureMessage: null,
            providerRefundRef: normalized.providerRefundRef,
          },
          tx,
        );
      });

      return { claimed: true, status: RefundStatus.APPROVED };
    }

    if (normalized.normalizedStatus === 'FAILED') {
      await this.recordProcessingFailure(
        refund,
        attempt.id,
        REFUND_ERROR_CODES.REFUND_PROCESSING_FAILED,
        normalized.safeFailureMessage ?? 'Provider declined or failed the refund request',
        true,
        correlationId,
      );
      return { claimed: true, status: RefundStatus.FAILED };
    }

    // Verified SUCCEEDED
    const providerRefundRef = normalized.providerRefundRef!;
    await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockRefundRowForUpdate(refund.id, tx);
      await this.repository.lockPaymentRowForUpdate(refund.paymentId, tx);

      const paymentSnap = await this.repository.getPaymentStatusSnapshot(refund.paymentId, tx);
      if (!paymentSnap) {
        throw new RefundException(
          HttpStatus.NOT_FOUND,
          REFUND_ERROR_CODES.REFUND_ORIGINAL_PAYMENT_NOT_FOUND,
          'Original payment was not found during settlement',
        );
      }

      await this.repository.updateAttempt(
        attempt.id,
        [RefundAttemptStatus.INITIATED, RefundAttemptStatus.PENDING],
        {
          attemptStatus: RefundAttemptStatus.SUCCEEDED,
          providerRefundRef,
          completedAt: new Date(),
          safeMetadata: {
            normalizedStatus: normalized.normalizedStatus,
            ...(normalized.providerTimestamp
              ? { providerTimestamp: normalized.providerTimestamp }
              : {}),
          },
        },
        tx,
      );

      const settleRes = await this.repository.settleReservedPaymentBalance(
        refund.paymentId,
        refund.amountPaise,
        tx,
      );
      if (settleRes.count !== 1) {
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_CONCURRENT_MODIFICATION,
          'Reserved refund balance mismatch during settlement',
        );
      }

      const nextPaymentStatus =
        paymentSnap.refundedAmountPaise + refund.amountPaise >= paymentSnap.capturedAmountPaise
          ? PaymentStatus.REFUNDED
          : PaymentStatus.PARTIALLY_REFUNDED;

      await this.paymentLifecycleService.transitionStatus(
        {
          paymentId: refund.paymentId,
          toStatus: nextPaymentStatus,
          changeSource: PaymentStatusChangeSource.PAYMENT_GATEWAY,
          reason: `Settled verified refund ${refund.refundReference} (${providerRefundRef})`,
          refundDeltaPaise: refund.amountPaise,
          referenceIdentifier: refund.id,
        },
        tx,
      );

      await this.repository.markRefundProcessed(refund.id, providerRefundRef, tx);

      await this.lifecycleService.recordTransition(
        {
          refundId: refund.id,
          previousStatus: RefundStatus.PROCESSING,
          newStatus: RefundStatus.PROCESSED,
          changeSource: PaymentStatusChangeSource.PAYMENT_GATEWAY,
          reason: `Refund settled via provider (${providerRefundRef})`,
          referenceIdentifier: correlationId ?? refund.id,
        },
        tx,
      );
    });

    this.logger.logStructured('info', {
      context: 'RefundService',
      requestId: correlationId ?? 'unknown',
      action: 'refund_settled_successfully',
      refundId: refund.id,
      refundReference: refund.refundReference,
      paymentId: refund.paymentId,
      amountPaise: refund.amountPaise,
      providerRefundRef,
    });

    if (this.creditNoteQueueService) {
      await this.creditNoteQueueService
        .enqueueEvaluateRefundEligibility({ refundId: refund.id, correlationId })
        .catch(() => undefined);
    }

    return { claimed: true, status: RefundStatus.PROCESSED };
  }

  async retryFailedRefund(
    actor: AuthenticatedActor,
    refundId: string,
    correlationId?: string,
  ): Promise<AdminRefundResponseDto> {
    this.accessPolicy.assertCanApproveOrRejectRefund(actor);

    const existing = await this.repository.findRefundWithDetailsById(refundId);
    if (!existing) {
      throw new RefundException(
        HttpStatus.NOT_FOUND,
        REFUND_ERROR_CODES.REFUND_NOT_FOUND,
        'Refund was not found',
      );
    }

    if (existing.status !== RefundStatus.FAILED || existing.retryCount >= existing.maxRetries) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_NOT_ELIGIBLE_FOR_RETRY,
        'Refund cannot be retried in its current state',
      );
    }

    await this.queueService.enqueueRefund(
      { refundId: existing.id, correlationId, reason: 'manual_retry' },
      { retrySequence: existing.retryCount + 100 },
    );

    return this.toAdminResponseDto(existing);
  }

  async recoverDueRefunds(
    limit = 25,
    processInlineWhenQueueUnavailable = false,
  ): Promise<{ scanned: number; queued: number; processedInline: number }> {
    const now = new Date();
    const staleLockBefore = new Date(now.getTime() - STALE_REFUND_LOCK_MS);
    const due = await this.repository.findDueRefundsForRecovery(limit, staleLockBefore, now);

    let queued = 0;
    let processedInline = 0;

    for (const refund of due) {
      const ok = await this.queueService.enqueueRefund(
        { refundId: refund.id, reason: 'durable_outbox_recovery' },
        { retrySequence: refund.retryCount + 1 },
      );
      if (ok) {
        queued += 1;
      } else if (processInlineWhenQueueUnavailable) {
        const res = await this.processApprovedRefund(refund.id, `recovery-${refund.id}`);
        if (res.claimed) {
          processedInline += 1;
        }
      }
    }

    return { scanned: due.length, queued, processedInline };
  }

  private async recordProcessingFailure(
    refund: RefundWithDetails,
    attemptId: string,
    errorCode: RefundErrorCode | string,
    safeMessage: string,
    retryable: boolean,
    correlationId?: string,
  ): Promise<void> {
    const nextRetryCount = refund.retryCount + 1;
    const scheduleRetry = retryable && nextRetryCount < refund.maxRetries;
    const backoffMs =
      PAYMENT_REFUND_BACKOFF_DELAY_MS * Math.pow(2, Math.max(0, nextRetryCount - 1));
    const nextRetryAt = scheduleRetry ? new Date(Date.now() + backoffMs) : null;

    await this.repository.runInTransaction(async (tx) => {
      await this.repository.updateAttempt(
        attemptId,
        [RefundAttemptStatus.INITIATED, RefundAttemptStatus.PENDING],
        {
          attemptStatus: RefundAttemptStatus.FAILED,
          errorCode,
          safeFailureMessage: safeMessage.slice(0, 300),
          completedAt: new Date(),
        },
        tx,
      );

      await this.repository.markRefundPendingOrRetryable(
        refund.id,
        {
          status: RefundStatus.FAILED,
          retryCount: nextRetryCount,
          nextRetryAt,
          errorCode,
          safeFailureMessage: safeMessage.slice(0, 300),
        },
        tx,
      );

      await this.lifecycleService.recordTransition(
        {
          refundId: refund.id,
          previousStatus: RefundStatus.PROCESSING,
          newStatus: RefundStatus.FAILED,
          changeSource: PaymentStatusChangeSource.SYSTEM,
          reason: `${errorCode}: ${safeMessage.slice(0, 200)}`,
          referenceIdentifier: correlationId ?? refund.id,
        },
        tx,
      );
    });

    this.logger.logStructured('warn', {
      context: 'RefundService',
      requestId: correlationId ?? 'unknown',
      action: 'refund_processing_failed',
      refundId: refund.id,
      refundReference: refund.refundReference,
      errorCode,
      retryCount: nextRetryCount,
      retryScheduled: scheduleRetry,
    });
  }

  private mapGatewayRefundError(error: unknown): { code: RefundErrorCode; message: string } {
    if (error instanceof AppException) {
      if (error.errorCode === 'PAYMENT_PROVIDER_UNAVAILABLE') {
        return {
          code: REFUND_ERROR_CODES.REFUND_PROVIDER_UNAVAILABLE,
          message: 'Refund processing is temporarily unavailable',
        };
      }
      const knownCodes = new Set<string>(Object.values(REFUND_ERROR_CODES));
      return {
        code: knownCodes.has(error.errorCode)
          ? (error.errorCode as RefundErrorCode)
          : REFUND_ERROR_CODES.REFUND_PROVIDER_RESPONSE_INVALID,
        message: error.message,
      };
    }

    if (error instanceof Error) {
      const codeProp = (error as Error & { code?: unknown }).code;
      const lower = error.message.toLowerCase();
      if (
        error.name === 'TimeoutError' ||
        error.name === 'AbortError' ||
        codeProp === 'ETIMEDOUT' ||
        codeProp === 'ABORT_ERR' ||
        lower.includes('timeout') ||
        lower.includes('timed out')
      ) {
        return {
          code: REFUND_ERROR_CODES.REFUND_PROVIDER_TIMEOUT,
          message: 'Provider refund request timed out',
        };
      }
    }

    return {
      code: REFUND_ERROR_CODES.REFUND_PROCESSING_FAILED,
      message: 'Internal processing failed unexpectedly',
    };
  }

  private validateIdempotencyKey(rawKey: string | undefined): string {
    if (rawKey === undefined || rawKey.trim() === '') {
      throw new RefundException(
        HttpStatus.BAD_REQUEST,
        REFUND_ERROR_CODES.REFUND_IDEMPOTENCY_KEY_REQUIRED,
        'Idempotency-Key header is required',
        [
          {
            field: 'Idempotency-Key',
            code: 'REQUIRED',
            message: 'Idempotency-Key header is required',
          },
        ],
      );
    }

    const trimmed = rawKey.trim();
    if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
      throw new RefundException(
        HttpStatus.BAD_REQUEST,
        REFUND_ERROR_CODES.REFUND_IDEMPOTENCY_KEY_INVALID,
        'Idempotency-Key header is invalid',
        [
          {
            field: 'Idempotency-Key',
            code: 'INVALID_FORMAT',
            message: 'Idempotency-Key must contain 1-128 safe characters',
          },
        ],
      );
    }
    return trimmed;
  }

  private assertIdempotencyMatches(
    existing: RefundWithDetails,
    orderId: string,
    amountPaise: number,
    currency: string,
    reason: string,
    normalizedNote: string | null,
  ): void {
    if (
      existing.orderId !== orderId ||
      existing.amountPaise !== amountPaise ||
      existing.currency !== currency ||
      existing.reason !== reason ||
      (existing.internalNote ?? null) !== normalizedNote
    ) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_IDEMPOTENCY_CONFLICT,
        'Idempotency-Key was reused with incompatible refund request data',
      );
    }
  }

  private isUniqueConstraintViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private toAdminResponseDto(refund: RefundWithDetails): AdminRefundResponseDto {
    return {
      id: refund.id,
      refundReference: refund.refundReference,
      orderId: refund.orderId,
      paymentId: refund.paymentId,
      originalPaymentReference: refund.payment.paymentReference,
      provider: refund.provider,
      amountPaise: refund.amountPaise,
      currency: refund.currency,
      status: refund.status,
      reason: refund.reason,
      internalNote: refund.internalNote,
      createdByUserId: refund.createdByUserId,
      approvedByUserId: refund.approvedByUserId,
      approvalReason: refund.approvalReason,
      approvedAt: refund.approvedAt ? refund.approvedAt.toISOString() : null,
      rejectedByUserId: refund.rejectedByUserId,
      rejectionReason: refund.rejectionReason,
      rejectedAt: refund.rejectedAt ? refund.rejectedAt.toISOString() : null,
      providerRefundRef: refund.providerRefundRef,
      retryCount: refund.retryCount,
      errorCode: refund.errorCode,
      safeFailureMessage: refund.safeFailureMessage,
      completedAt: refund.completedAt ? refund.completedAt.toISOString() : null,
      createdAt: refund.createdAt.toISOString(),
      updatedAt: refund.updatedAt.toISOString(),
      attempts: refund.attempts.map((a) => ({
        id: a.id,
        attemptNumber: a.attemptNumber,
        provider: a.provider,
        attemptStatus: a.attemptStatus,
        providerRefundRef: a.providerRefundRef,
        requestedAmountPaise: a.requestedAmountPaise,
        currency: a.currency,
        errorCode: a.errorCode,
        safeFailureMessage: a.safeFailureMessage,
        startedAt: a.startedAt.toISOString(),
        completedAt: a.completedAt ? a.completedAt.toISOString() : null,
      })),
      statusHistory: refund.statusHistory.map((h) => ({
        previousStatus: h.previousStatus,
        newStatus: h.newStatus,
        changeSource: h.changeSource,
        reason: h.reason,
        recordedAt: h.recordedAt.toISOString(),
      })),
    };
  }

  private toCustomerRefundItemDto(refund: Refund) {
    return {
      refundId: refund.id,
      refundReference: refund.refundReference,
      amountPaise: refund.amountPaise,
      currency: refund.currency,
      status: refund.status,
      reason: refund.reason,
      requestedAt: refund.createdAt.toISOString(),
      updatedAt: refund.updatedAt.toISOString(),
    };
  }
}
