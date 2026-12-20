import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import {
  BusinessAccountStatus,
  BusinessVerificationStatus,
  GuestOtpVerificationStatus,
  OrderChannel,
  OrderStatus,
  OrderStatusActorType,
  type PaymentAttempt,
  PaymentAttemptStatus,
  type PaymentProvider,
  PaymentStatus,
  PaymentStatusChangeSource,
  Prisma,
} from '../../generated/prisma/client';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import type { CreatePaymentAttemptDto } from './dto/create-payment-attempt.dto';
import type { InitiatePaymentDto } from './dto/initiate-payment.dto';
import type {
  CustomerPaymentAttemptDto,
  PaymentStatusResponseDto,
  PrivilegedPaymentDetailResponseDto,
} from './dto/payment-response.dto';
import { PaymentGatewayResponseValidator } from './gateway/payment-gateway-response.validator';
import type {
  GatewayInitiatePaymentRequest,
  NormalizedGatewayResponse,
} from './gateway/payment-gateway.interface';
import { PaymentGatewayRegistry } from './gateway/payment-gateway.registry';
import { PaymentAccessPolicy } from './payment-access.policy';
import { PaymentLifecycleService } from './payment-lifecycle.service';
import { PaymentRepository, type PaymentWithRelations } from './payment.repository';
import { PromotionUsageService } from '../promotions/promotion-usage.service';

const BLOCKING_ORDER_PAYMENT_STATUSES: PaymentStatus[] = [
  PaymentStatus.CREATED,
  PaymentStatus.PENDING,
  PaymentStatus.AUTHORIZED,
  PaymentStatus.CAPTURED,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];

const PAID_ORDER_PAYMENT_STATUSES: PaymentStatus[] = [
  PaymentStatus.CAPTURED,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];

const ACTIVE_ATTEMPT_STATUSES: PaymentAttemptStatus[] = [
  PaymentAttemptStatus.INITIATED,
  PaymentAttemptStatus.PENDING,
  PaymentAttemptStatus.AUTHORIZED,
];

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

export interface InitiatePaymentResult {
  payment: PaymentStatusResponseDto;
  created: boolean;
}

@Injectable()
export class PaymentService {
  constructor(
    private readonly repository: PaymentRepository,
    private readonly lifecycleService: PaymentLifecycleService,
    private readonly accessPolicy: PaymentAccessPolicy,
    private readonly gatewayRegistry: PaymentGatewayRegistry,
    private readonly responseValidator: PaymentGatewayResponseValidator,
    private readonly logger: StructuredLoggerService,
    @Optional() private readonly promotionUsageService?: PromotionUsageService,
  ) {}

  async initiatePayment(
    actor: AuthenticatedActor,
    idempotencyKey: string,
    dto: InitiatePaymentDto,
    correlationId?: string,
  ): Promise<InitiatePaymentResult> {
    const normalizedKey = this.validateIdempotencyKey(idempotencyKey);
    const resolvedProvider = dto.provider ?? this.gatewayRegistry.getConfiguredProviderCode();
    this.gatewayRegistry.assertProviderPermittedAndAvailable(resolvedProvider);

    try {
      const result = await this.repository.runInTransaction(async (tx) => {
        await this.repository.lockOrderRowForPayment(dto.orderId, tx);

        const order = await this.repository.findOrderForPayment(dto.orderId, tx);
        if (!order) {
          throw new AppException(
            'Customer order was not found.',
            HttpStatus.NOT_FOUND,
            'ORDER_NOT_FOUND',
          );
        }

        this.accessPolicy.assertCanInitiateForOrder(actor, order);

        const existingByKey = await this.repository.findPaymentWithDetailsByIdempotencyKey(
          normalizedKey,
          tx,
        );
        if (existingByKey) {
          this.assertIdempotencyMatch(actor, existingByKey, dto, resolvedProvider);
          return { payment: existingByKey, created: false };
        }

        this.assertOrderEligibleForPayment(order);

        const blocking = await this.repository.findBlockingPaymentByOrderId(
          order.id,
          BLOCKING_ORDER_PAYMENT_STATUSES,
          tx,
        );
        if (blocking) {
          if (PAID_ORDER_PAYMENT_STATUSES.includes(blocking.status)) {
            throw new AppException(
              'This order already has a completed payment.',
              HttpStatus.CONFLICT,
              'ORDER_ALREADY_PAID',
            );
          }

          throw new AppException(
            'An active payment already exists for this order.',
            HttpStatus.CONFLICT,
            'ACTIVE_PAYMENT_ALREADY_EXISTS',
          );
        }

        const created = await tx.payment.create({
          data: {
            paymentReference: `PAY-${randomBytes(8).toString('hex').toUpperCase()}`,
            idempotencyKey: normalizedKey,
            orderId: order.id,
            customerId: order.customerId,
            provider: resolvedProvider,
            paymentMethod: dto.paymentMethod ?? null,
            status: PaymentStatus.CREATED,
            currency: order.currency,
            expectedAmountPaise: order.totalPayablePaise,
          },
        });

        await tx.paymentStatusHistory.create({
          data: {
            paymentId: created.id,
            previousStatus: null,
            newStatus: PaymentStatus.CREATED,
            changeSource: PaymentStatusChangeSource.BACKEND,
            reason: 'Payment initialized for eligible order',
            referenceIdentifier: correlationId,
          },
        });

        const loaded = await this.repository.findPaymentWithDetailsById(created.id, tx);
        if (!loaded) {
          throw new AppException(
            'Failed to load created payment.',
            HttpStatus.INTERNAL_SERVER_ERROR,
            'INTERNAL_SERVER_ERROR',
          );
        }

        return { payment: loaded, created: true };
      });

      this.logger.logStructured('info', {
        context: 'PaymentService',
        requestId: correlationId ?? 'unknown',
        action: result.created ? 'payment_created' : 'payment_idempotent_replay',
        paymentId: result.payment.id,
        paymentReference: result.payment.paymentReference,
        orderId: result.payment.orderId,
        provider: result.payment.provider,
        status: result.payment.status,
      });

      return {
        payment: this.toCustomerSafeResponse(result.payment),
        created: result.created,
      };
    } catch (error) {
      if (this.isUniqueConstraintViolation(error)) {
        const winner = await this.repository.findPaymentWithDetailsByIdempotencyKey(normalizedKey);
        if (winner) {
          this.assertIdempotencyMatch(actor, winner, dto, resolvedProvider);
          return {
            payment: this.toCustomerSafeResponse(winner),
            created: false,
          };
        }

        throw new AppException(
          'An active payment already exists for this order.',
          HttpStatus.CONFLICT,
          'ACTIVE_PAYMENT_ALREADY_EXISTS',
        );
      }

      throw error;
    }
  }

  async getPaymentStatus(
    actor: AuthenticatedActor,
    paymentId: string,
  ): Promise<PaymentStatusResponseDto> {
    const payment = await this.repository.findPaymentWithDetailsById(paymentId);
    if (!payment) {
      throw new AppException('Payment was not found.', HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND');
    }

    this.accessPolicy.assertCanReadPaymentStatus(actor, payment);
    return this.toCustomerSafeResponse(payment);
  }

  async getOrderPaymentStatus(
    actor: AuthenticatedActor,
    orderId: string,
  ): Promise<PaymentStatusResponseDto> {
    const order = await this.repository.findOrderForPayment(orderId);
    if (!order) {
      throw new AppException(
        'Customer order was not found.',
        HttpStatus.NOT_FOUND,
        'ORDER_NOT_FOUND',
      );
    }

    if (actor.kind === 'STAFF') {
      this.accessPolicy.assertPrivilegedFinancialAccess(actor);
    } else {
      this.accessPolicy.assertCanInitiateForOrder(actor, order);
    }

    const payment = await this.repository.findLatestPaymentForOrder(orderId);
    if (!payment) {
      throw new AppException(
        'No payment record exists for this order.',
        HttpStatus.NOT_FOUND,
        'PAYMENT_NOT_FOUND',
      );
    }

    return this.toCustomerSafeResponse(payment);
  }

  async getPrivilegedPaymentDetails(
    actor: AuthenticatedActor,
    paymentId: string,
  ): Promise<PrivilegedPaymentDetailResponseDto> {
    this.accessPolicy.assertPrivilegedFinancialAccess(actor);

    const payment = await this.repository.findPaymentWithDetailsById(paymentId);
    if (!payment) {
      throw new AppException('Payment was not found.', HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND');
    }

    return this.toPrivilegedDetailResponse(payment);
  }

  async createAttempt(
    actor: AuthenticatedActor,
    paymentId: string,
    dto: CreatePaymentAttemptDto,
    correlationId?: string,
  ): Promise<CustomerPaymentAttemptDto> {
    const { payment, createdAttempt, gateway } = await this.repository.runInTransaction(
      async (tx) => {
        await this.repository.lockPaymentRowForUpdate(paymentId, tx);

        const loadedPayment = await this.repository.findPaymentWithDetailsById(paymentId, tx);
        if (!loadedPayment) {
          throw new AppException(
            'Payment was not found.',
            HttpStatus.NOT_FOUND,
            'PAYMENT_NOT_FOUND',
          );
        }

        this.accessPolicy.assertCanRetryPayment(actor, loadedPayment);

        if (
          loadedPayment.status !== PaymentStatus.CREATED &&
          loadedPayment.status !== PaymentStatus.PENDING
        ) {
          throw new AppException(
            `Cannot create a payment attempt while payment is in ${loadedPayment.status} status.`,
            HttpStatus.CONFLICT,
            'PAYMENT_NOT_ELIGIBLE_FOR_ATTEMPT',
          );
        }

        if (loadedPayment.currency !== 'INR') {
          throw new AppException(
            'Unsupported payment currency.',
            HttpStatus.CONFLICT,
            'UNSUPPORTED_CURRENCY',
          );
        }

        const resolvedGateway = this.gatewayRegistry.assertProviderPermittedAndAvailable(
          loadedPayment.provider,
        );

        const activeAttempt = loadedPayment.attempts.find((item) =>
          ACTIVE_ATTEMPT_STATUSES.includes(item.attemptStatus),
        );
        if (activeAttempt) {
          throw new AppException(
            'An active payment attempt is already in progress.',
            HttpStatus.CONFLICT,
            'ACTIVE_ATTEMPT_ALREADY_EXISTS',
          );
        }

        const maxAttemptNumber = loadedPayment.attempts.reduce(
          (max, item) => Math.max(max, item.attemptNumber),
          0,
        );

        const newAttempt = await tx.paymentAttempt.create({
          data: {
            paymentId: loadedPayment.id,
            attemptNumber: maxAttemptNumber + 1,
            provider: loadedPayment.provider,
            providerOrderRef: dto.providerOrderRef ?? null,
            attemptStatus: PaymentAttemptStatus.INITIATED,
            requestedAmountPaise: loadedPayment.expectedAmountPaise,
            currency: loadedPayment.currency,
          },
        });

        if (loadedPayment.status === PaymentStatus.CREATED) {
          await this.lifecycleService.transitionStatus(
            {
              paymentId: loadedPayment.id,
              toStatus: PaymentStatus.PENDING,
              changeSource: PaymentStatusChangeSource.BACKEND,
              reason: `Payment attempt #${newAttempt.attemptNumber} initiated`,
              referenceIdentifier: correlationId,
            },
            tx,
          );
        }

        return {
          payment: loadedPayment,
          createdAttempt: newAttempt,
          gateway: resolvedGateway,
        };
      },
    );

    const gatewayRequest: GatewayInitiatePaymentRequest = {
      internalPaymentId: payment.id,
      paymentReference: payment.paymentReference,
      paymentAttemptId: createdAttempt.id,
      attemptNumber: createdAttempt.attemptNumber,
      orderId: payment.orderId,
      orderNumber: payment.order.orderNumber,
      amountPaise: payment.expectedAmountPaise,
      currency: 'INR',
      paymentMethod: payment.paymentMethod,
      idempotencyKey: payment.idempotencyKey,
      providerOrderRef: createdAttempt.providerOrderRef,
    };

    let normalized: NormalizedGatewayResponse;
    try {
      const rawResponse = await gateway.initiatePayment(gatewayRequest);
      normalized = this.responseValidator.validate(rawResponse, {
        expectedProvider: payment.provider,
        expectedAmountPaise: payment.expectedAmountPaise,
        expectedCurrency: payment.currency,
        requireReference: true,
        isInitiation: true,
      });
    } catch (error) {
      const failure = this.normalizeGatewayException(error);
      await this.repository.updateAttempt(createdAttempt.id, [PaymentAttemptStatus.INITIATED], {
        attemptStatus: PaymentAttemptStatus.FAILED,
        failureCode: failure.errorCode,
        safeFailureMessage: failure.message,
        completedAt: new Date(),
      });

      this.logger.logStructured('warn', {
        context: 'PaymentService',
        requestId: correlationId ?? 'unknown',
        action: 'payment_attempt_gateway_error',
        paymentId: payment.id,
        attemptId: createdAttempt.id,
        attemptNumber: createdAttempt.attemptNumber,
        provider: payment.provider,
        failureCode: failure.errorCode,
      });

      throw failure;
    }

    if (
      normalized.normalizedStatus === 'FAILED' ||
      normalized.normalizedStatus === 'EXPIRED' ||
      normalized.normalizedStatus === 'CANCELLED'
    ) {
      const mappedAttemptStatus =
        normalized.normalizedStatus === 'EXPIRED'
          ? PaymentAttemptStatus.EXPIRED
          : normalized.normalizedStatus === 'CANCELLED'
            ? PaymentAttemptStatus.CANCELLED
            : PaymentAttemptStatus.FAILED;
      const safeFailureCode =
        normalized.safeFailureCode ?? `GATEWAY_INITIATION_${normalized.normalizedStatus}`;
      const safeFailureMessage =
        normalized.safeFailureMessage ??
        'Payment initiation could not be completed at the provider.';

      await this.repository.runInTransaction(async (tx) => {
        await this.repository.updateAttempt(
          createdAttempt.id,
          [PaymentAttemptStatus.INITIATED],
          {
            attemptStatus: mappedAttemptStatus,
            providerOrderRef: normalized.providerOrderRef ?? createdAttempt.providerOrderRef,
            providerPaymentRef: normalized.providerTransactionRef,
            failureCode: safeFailureCode,
            safeFailureMessage,
            completedAt: new Date(),
          },
          tx,
        );

        if (normalized.providerOrderRef) {
          await this.repository.setPaymentGatewayOrderRefIfAbsent(
            payment.id,
            normalized.providerOrderRef,
            tx,
          );
        }
      });

      this.logger.logStructured('warn', {
        context: 'PaymentService',
        requestId: correlationId ?? 'unknown',
        action: 'payment_attempt_gateway_rejected',
        paymentId: payment.id,
        attemptId: createdAttempt.id,
        attemptNumber: createdAttempt.attemptNumber,
        provider: payment.provider,
        normalizedStatus: normalized.normalizedStatus,
        failureCode: safeFailureCode,
      });

      throw new AppException(
        safeFailureMessage,
        HttpStatus.BAD_GATEWAY,
        'PAYMENT_GATEWAY_INITIATION_FAILED',
      );
    }

    const persistedAttemptStatus =
      normalized.normalizedStatus === 'CREATED'
        ? PaymentAttemptStatus.INITIATED
        : PaymentAttemptStatus.PENDING;

    const persistedAttempt = await this.repository.runInTransaction(async (tx) => {
      await this.repository.updateAttempt(
        createdAttempt.id,
        [PaymentAttemptStatus.INITIATED],
        {
          attemptStatus: persistedAttemptStatus,
          providerOrderRef: normalized.providerOrderRef ?? createdAttempt.providerOrderRef,
          providerPaymentRef: normalized.providerTransactionRef,
          safeMetadata: {
            normalizedStatus: normalized.normalizedStatus,
            ...(normalized.providerTimestamp
              ? { providerTimestamp: normalized.providerTimestamp }
              : {}),
          },
        },
        tx,
      );

      if (normalized.providerOrderRef) {
        await this.repository.setPaymentGatewayOrderRefIfAbsent(
          payment.id,
          normalized.providerOrderRef,
          tx,
        );
      }

      const reloaded = await this.repository.findAttemptById(createdAttempt.id, tx);
      if (!reloaded) {
        throw new AppException(
          'Payment attempt was not found after gateway initiation.',
          HttpStatus.INTERNAL_SERVER_ERROR,
          'INTERNAL_SERVER_ERROR',
        );
      }

      return reloaded;
    });

    this.logger.logStructured('info', {
      context: 'PaymentService',
      requestId: correlationId ?? 'unknown',
      action: 'payment_attempt_created',
      paymentId: payment.id,
      attemptId: persistedAttempt.id,
      attemptNumber: persistedAttempt.attemptNumber,
      provider: persistedAttempt.provider,
      attemptStatus: persistedAttempt.attemptStatus,
    });

    return this.toCustomerAttemptDto(persistedAttempt);
  }

  async getAttemptsForPayment(
    actor: AuthenticatedActor,
    paymentId: string,
  ): Promise<CustomerPaymentAttemptDto[]> {
    const payment = await this.repository.findPaymentWithDetailsById(paymentId);
    if (!payment) {
      throw new AppException('Payment was not found.', HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND');
    }

    this.accessPolicy.assertCanReadPaymentStatus(actor, payment);
    const attempts = await this.repository.listAttemptsByPaymentId(paymentId);
    return attempts.map((item) => this.toCustomerAttemptDto(item));
  }

  async markAttemptPending(attemptId: string, providerOrderRef?: string): Promise<PaymentAttempt> {
    const result = await this.repository.updateAttempt(
      attemptId,
      [PaymentAttemptStatus.INITIATED],
      {
        attemptStatus: PaymentAttemptStatus.PENDING,
        ...(providerOrderRef ? { providerOrderRef } : {}),
      },
    );

    if (result.count !== 1) {
      throw new AppException(
        'Payment attempt cannot transition to PENDING from its current state.',
        HttpStatus.CONFLICT,
        'INVALID_PAYMENT_ATTEMPT_TRANSITION',
      );
    }

    const updated = await this.repository.findAttemptById(attemptId);
    if (!updated) {
      throw new AppException(
        'Payment attempt was not found.',
        HttpStatus.NOT_FOUND,
        'PAYMENT_ATTEMPT_NOT_FOUND',
      );
    }
    return updated;
  }

  async markAttemptFailed(
    attemptId: string,
    failureCode: string,
    safeFailureMessage: string,
  ): Promise<PaymentAttempt> {
    const result = await this.repository.updateAttempt(
      attemptId,
      [
        PaymentAttemptStatus.INITIATED,
        PaymentAttemptStatus.PENDING,
        PaymentAttemptStatus.AUTHORIZED,
      ],
      {
        attemptStatus: PaymentAttemptStatus.FAILED,
        failureCode,
        safeFailureMessage,
        completedAt: new Date(),
      },
    );

    if (result.count !== 1) {
      throw new AppException(
        'Payment attempt cannot be marked FAILED from its current state.',
        HttpStatus.CONFLICT,
        'INVALID_PAYMENT_ATTEMPT_TRANSITION',
      );
    }

    const updated = await this.repository.findAttemptById(attemptId);
    if (!updated) {
      throw new AppException(
        'Payment attempt was not found.',
        HttpStatus.NOT_FOUND,
        'PAYMENT_ATTEMPT_NOT_FOUND',
      );
    }
    return updated;
  }

  async markAttemptExpired(attemptId: string): Promise<PaymentAttempt> {
    const result = await this.repository.updateAttempt(
      attemptId,
      [PaymentAttemptStatus.INITIATED, PaymentAttemptStatus.PENDING],
      {
        attemptStatus: PaymentAttemptStatus.EXPIRED,
        completedAt: new Date(),
      },
    );

    if (result.count !== 1) {
      throw new AppException(
        'Payment attempt cannot be marked EXPIRED from its current state.',
        HttpStatus.CONFLICT,
        'INVALID_PAYMENT_ATTEMPT_TRANSITION',
      );
    }

    const updated = await this.repository.findAttemptById(attemptId);
    if (!updated) {
      throw new AppException(
        'Payment attempt was not found.',
        HttpStatus.NOT_FOUND,
        'PAYMENT_ATTEMPT_NOT_FOUND',
      );
    }
    return updated;
  }

  /**
   * Server-side authoritative gateway verification workflow.
   * Never exposed as an unverified customer status-mutation endpoint.
   */
  async verifyAndApplyAttemptResult(
    paymentId: string,
    attemptId: string,
    verificationPayload?: Record<string, string>,
    correlationId?: string,
  ): Promise<PaymentStatusResponseDto> {
    const loadedPayment = await this.repository.findPaymentWithDetailsById(paymentId);
    if (!loadedPayment) {
      throw new AppException('Payment was not found.', HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND');
    }

    const targetAttempt = loadedPayment.attempts.find((item) => item.id === attemptId);
    if (!targetAttempt) {
      throw new AppException(
        'Payment attempt was not found.',
        HttpStatus.NOT_FOUND,
        'PAYMENT_ATTEMPT_NOT_FOUND',
      );
    }

    if (
      loadedPayment.status !== PaymentStatus.PENDING &&
      loadedPayment.status !== PaymentStatus.AUTHORIZED
    ) {
      throw new AppException(
        `Payment in status ${loadedPayment.status} cannot be verified.`,
        HttpStatus.CONFLICT,
        'PAYMENT_NOT_ELIGIBLE_FOR_VERIFICATION',
      );
    }

    if (!ACTIVE_ATTEMPT_STATUSES.includes(targetAttempt.attemptStatus)) {
      throw new AppException(
        `Payment attempt in status ${targetAttempt.attemptStatus} cannot be verified.`,
        HttpStatus.CONFLICT,
        'PAYMENT_ATTEMPT_NOT_ELIGIBLE_FOR_VERIFICATION',
      );
    }

    const gateway = this.gatewayRegistry.assertProviderPermittedAndAvailable(
      loadedPayment.provider,
    );

    let normalized: NormalizedGatewayResponse;
    try {
      const rawVerify = await gateway.verifyPayment({
        internalPaymentId: loadedPayment.id,
        paymentAttemptId: targetAttempt.id,
        expectedAmountPaise: loadedPayment.expectedAmountPaise,
        expectedCurrency: 'INR',
        providerOrderRef: targetAttempt.providerOrderRef,
        providerTransactionRef: targetAttempt.providerPaymentRef,
        verificationPayload,
      });

      normalized = this.responseValidator.validate(rawVerify, {
        expectedProvider: loadedPayment.provider,
        expectedAmountPaise: loadedPayment.expectedAmountPaise,
        expectedCurrency: loadedPayment.currency,
        requireReference: true,
        isInitiation: false,
      });
    } catch (error) {
      const failure = this.normalizeGatewayException(error);
      this.logger.logStructured('warn', {
        context: 'PaymentService',
        requestId: correlationId ?? 'unknown',
        action: 'payment_verification_gateway_error',
        paymentId: loadedPayment.id,
        attemptId: targetAttempt.id,
        provider: loadedPayment.provider,
        failureCode: failure.errorCode,
      });
      throw failure;
    }

    if (normalized.normalizedStatus === 'SUCCESS') {
      if (
        !normalized.isAuthoritativelyVerified ||
        !normalized.providerTransactionRef ||
        normalized.amountPaise !== loadedPayment.expectedAmountPaise
      ) {
        throw new AppException(
          'Authoritative gateway verification proof is required to mark payment captured.',
          HttpStatus.FORBIDDEN,
          'UNVERIFIED_PAYMENT_PROOF_REQUIRED',
        );
      }

      const verifiedTxRef = normalized.providerTransactionRef;
      const verifiedAmount = normalized.amountPaise;

      await this.repository.runInTransaction(async (tx) => {
        await this.repository.lockPaymentRowForUpdate(paymentId, tx);

        const attemptUpdate = await this.repository.updateAttempt(
          targetAttempt.id,
          ACTIVE_ATTEMPT_STATUSES,
          {
            attemptStatus: PaymentAttemptStatus.CAPTURED,
            providerOrderRef: normalized.providerOrderRef ?? targetAttempt.providerOrderRef,
            providerPaymentRef: verifiedTxRef,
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

        if (attemptUpdate.count !== 1) {
          throw new AppException(
            'Payment attempt state changed concurrently during verification.',
            HttpStatus.CONFLICT,
            'INVALID_PAYMENT_ATTEMPT_TRANSITION',
          );
        }

        await this.lifecycleService.transitionStatus(
          {
            paymentId: loadedPayment.id,
            toStatus: PaymentStatus.CAPTURED,
            changeSource: PaymentStatusChangeSource.PAYMENT_GATEWAY,
            reason: 'Authoritative gateway verification confirmed payment capture',
            referenceIdentifier: correlationId,
            verifiedEvidence: {
              changeSource: PaymentStatusChangeSource.PAYMENT_GATEWAY,
              gatewayPaymentRef: verifiedTxRef,
              gatewayOrderRef: normalized.providerOrderRef ?? undefined,
              verifiedAmountPaise: verifiedAmount,
              referenceIdentifier: correlationId,
            },
          },
          tx,
        );

        await this.repository.confirmOrderFromVerifiedPayment(
          loadedPayment.orderId,
          loadedPayment.paymentReference,
          tx,
        );
      });
    } else if (
      normalized.normalizedStatus === 'FAILED' ||
      normalized.normalizedStatus === 'EXPIRED' ||
      normalized.normalizedStatus === 'CANCELLED'
    ) {
      const mappedStatus =
        normalized.normalizedStatus === 'EXPIRED'
          ? PaymentAttemptStatus.EXPIRED
          : normalized.normalizedStatus === 'CANCELLED'
            ? PaymentAttemptStatus.CANCELLED
            : PaymentAttemptStatus.FAILED;

      await this.repository.updateAttempt(targetAttempt.id, ACTIVE_ATTEMPT_STATUSES, {
        attemptStatus: mappedStatus,
        failureCode: normalized.safeFailureCode ?? `GATEWAY_VERIFY_${normalized.normalizedStatus}`,
        safeFailureMessage:
          normalized.safeFailureMessage ??
          'Payment could not be completed at the payment provider.',
        completedAt: new Date(),
      });
    }

    const updatedPayment = await this.repository.findPaymentWithDetailsById(paymentId);
    if (!updatedPayment) {
      throw new AppException('Payment was not found.', HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND');
    }

    this.logger.logStructured('info', {
      context: 'PaymentService',
      requestId: correlationId ?? 'unknown',
      action: 'payment_verification_applied',
      paymentId: updatedPayment.id,
      attemptId: targetAttempt.id,
      normalizedStatus: normalized.normalizedStatus,
      paymentStatus: updatedPayment.status,
    });

    return this.toCustomerSafeResponse(updatedPayment);
  }

  async expirePayment(
    paymentId: string,
    reason = 'Payment session expired',
    correlationId?: string,
  ): Promise<PaymentStatusResponseDto> {
    await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockPaymentRowForUpdate(paymentId, tx);

      await this.lifecycleService.transitionStatus(
        {
          paymentId,
          toStatus: PaymentStatus.EXPIRED,
          changeSource: PaymentStatusChangeSource.SYSTEM,
          reason,
          failureCode: 'PAYMENT_EXPIRED',
          safeFailureMessage: 'Payment window expired before completion.',
          referenceIdentifier: correlationId,
        },
        tx,
      );

      const attempts = await this.repository.listAttemptsByPaymentId(paymentId, tx);
      for (const attempt of attempts) {
        if (ACTIVE_ATTEMPT_STATUSES.includes(attempt.attemptStatus)) {
          await this.repository.updateAttempt(
            attempt.id,
            ACTIVE_ATTEMPT_STATUSES,
            {
              attemptStatus: PaymentAttemptStatus.EXPIRED,
              failureCode: 'PAYMENT_EXPIRED',
              safeFailureMessage: 'Payment window expired before completion.',
              completedAt: new Date(),
            },
            tx,
          );
        }
      }

      if (this.promotionUsageService) {
        const paymentRow = await tx.payment.findUnique({
          where: { id: paymentId },
          select: { orderId: true },
        });
        if (paymentRow?.orderId) {
          await this.promotionUsageService.releaseUsagesForOrder(
            paymentRow.orderId,
            reason,
            OrderStatusActorType.SYSTEM,
            null,
            correlationId,
            tx,
          );
        }
      }
    });

    const expired = await this.repository.findPaymentWithDetailsById(paymentId);
    if (!expired) {
      throw new AppException('Payment was not found.', HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND');
    }
    return this.toCustomerSafeResponse(expired);
  }

  async cancelPayment(
    paymentId: string,
    reason = 'Payment cancelled before completion',
    correlationId?: string,
  ): Promise<PaymentStatusResponseDto> {
    await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockPaymentRowForUpdate(paymentId, tx);

      await this.lifecycleService.transitionStatus(
        {
          paymentId,
          toStatus: PaymentStatus.CANCELLED,
          changeSource: PaymentStatusChangeSource.BACKEND,
          reason,
          failureCode: 'PAYMENT_CANCELLED',
          safeFailureMessage: 'Payment was cancelled before completion.',
          referenceIdentifier: correlationId,
        },
        tx,
      );

      const attempts = await this.repository.listAttemptsByPaymentId(paymentId, tx);
      for (const attempt of attempts) {
        if (ACTIVE_ATTEMPT_STATUSES.includes(attempt.attemptStatus)) {
          await this.repository.updateAttempt(
            attempt.id,
            ACTIVE_ATTEMPT_STATUSES,
            {
              attemptStatus: PaymentAttemptStatus.CANCELLED,
              failureCode: 'PAYMENT_CANCELLED',
              safeFailureMessage: 'Payment was cancelled before completion.',
              completedAt: new Date(),
            },
            tx,
          );
        }
      }

      if (this.promotionUsageService) {
        const paymentRow = await tx.payment.findUnique({
          where: { id: paymentId },
          select: { orderId: true },
        });
        if (paymentRow?.orderId) {
          await this.promotionUsageService.releaseUsagesForOrder(
            paymentRow.orderId,
            reason,
            OrderStatusActorType.SYSTEM,
            null,
            correlationId,
            tx,
          );
        }
      }
    });

    const cancelled = await this.repository.findPaymentWithDetailsById(paymentId);
    if (!cancelled) {
      throw new AppException('Payment was not found.', HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND');
    }
    return this.toCustomerSafeResponse(cancelled);
  }

  private validateIdempotencyKey(rawKey: string | undefined): string {
    const key = rawKey?.trim() ?? '';
    if (!IDEMPOTENCY_KEY_PATTERN.test(key)) {
      throw new AppException(
        'Idempotency-Key header is required and must be 1-128 safe characters.',
        HttpStatus.BAD_REQUEST,
        'INVALID_IDEMPOTENCY_KEY',
      );
    }
    return key;
  }

  private assertOrderEligibleForPayment(order: {
    customerId: string | null;
    guestOtpVerificationStatus: GuestOtpVerificationStatus;
    orderStatus: OrderStatus;
    orderChannel?: OrderChannel;
    businessProfile?: {
      id: string;
      accountStatus: BusinessAccountStatus;
      verificationStatus: BusinessVerificationStatus;
      requiresAdvancePayment: boolean;
    } | null;
    currency: string;
    totalPayablePaise: number;
  }): void {
    if (order.orderStatus !== OrderStatus.PENDING_PAYMENT) {
      throw new AppException(
        `Order in status ${order.orderStatus} is not eligible for payment.`,
        HttpStatus.CONFLICT,
        'ORDER_NOT_ELIGIBLE_FOR_PAYMENT',
      );
    }

    if (order.orderChannel === OrderChannel.B2B) {
      if (
        !order.businessProfile ||
        order.businessProfile.accountStatus === BusinessAccountStatus.SUSPENDED ||
        order.businessProfile.verificationStatus === BusinessVerificationStatus.SUSPENDED
      ) {
        throw new AppException(
          'Business account is suspended and cannot initiate new B2B payments.',
          HttpStatus.CONFLICT,
          'BUSINESS_ACCOUNT_SUSPENDED',
        );
      }

      if (order.businessProfile.verificationStatus !== BusinessVerificationStatus.APPROVED) {
        throw new AppException(
          'Business account verification must be approved before B2B payment.',
          HttpStatus.FORBIDDEN,
          'BUSINESS_APPROVAL_REQUIRED',
        );
      }
    }

    if (
      order.customerId === null &&
      order.guestOtpVerificationStatus !== GuestOtpVerificationStatus.VERIFIED
    ) {
      throw new AppException(
        'Guest order mobile verification must be completed before initiating payment.',
        HttpStatus.FORBIDDEN,
        'GUEST_OTP_NOT_VERIFIED',
      );
    }

    if (!Number.isInteger(order.totalPayablePaise) || order.totalPayablePaise <= 0) {
      throw new AppException(
        'Order payable amount must be a positive integer paise value.',
        HttpStatus.CONFLICT,
        'INVALID_ORDER_AMOUNT',
      );
    }

    if (order.currency !== 'INR') {
      throw new AppException(
        'Unsupported order currency for payment.',
        HttpStatus.CONFLICT,
        'UNSUPPORTED_CURRENCY',
      );
    }
  }

  private assertIdempotencyMatch(
    actor: AuthenticatedActor,
    existing: PaymentWithRelations,
    dto: InitiatePaymentDto,
    resolvedProvider: PaymentProvider,
  ): void {
    if (actor.kind === 'CUSTOMER' && existing.customerId !== actor.customerId) {
      throw new AppException(
        'Idempotency key conflicts with an existing payment.',
        HttpStatus.CONFLICT,
        'IDEMPOTENCY_KEY_CONFLICT',
      );
    }

    if (actor.kind === 'GUEST' && existing.orderId !== actor.orderId) {
      throw new AppException(
        'Idempotency key conflicts with an existing payment.',
        HttpStatus.CONFLICT,
        'IDEMPOTENCY_KEY_CONFLICT',
      );
    }

    if (
      existing.orderId !== dto.orderId ||
      existing.provider !== resolvedProvider ||
      (dto.paymentMethod !== undefined &&
        existing.paymentMethod !== null &&
        existing.paymentMethod !== dto.paymentMethod)
    ) {
      throw new AppException(
        'Idempotency-Key was already used with a different order or payment parameters.',
        HttpStatus.CONFLICT,
        'IDEMPOTENCY_KEY_CONFLICT',
      );
    }
  }

  private normalizeGatewayException(error: unknown): AppException {
    if (error instanceof AppException) {
      return error;
    }

    if (error instanceof Error) {
      const errCode = (error as Error & { code?: unknown }).code;
      const lowerMessage = error.message.toLowerCase();
      if (
        error.name === 'TimeoutError' ||
        error.name === 'AbortError' ||
        errCode === 'ETIMEDOUT' ||
        errCode === 'ABORT_ERR' ||
        lowerMessage.includes('timed out') ||
        lowerMessage.includes('timeout')
      ) {
        return new AppException(
          'Payment provider request timed out. Please try again.',
          HttpStatus.GATEWAY_TIMEOUT,
          'PAYMENT_GATEWAY_TIMEOUT',
        );
      }
    }

    return new AppException(
      'Payment provider could not initiate the payment. Please try again.',
      HttpStatus.BAD_GATEWAY,
      'PAYMENT_GATEWAY_ERROR',
    );
  }

  private isUniqueConstraintViolation(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      return error.code === 'P2002';
    }
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private toCustomerAttemptDto(attempt: PaymentAttempt): CustomerPaymentAttemptDto {
    return {
      id: attempt.id,
      attemptNumber: attempt.attemptNumber,
      provider: attempt.provider,
      attemptStatus: attempt.attemptStatus,
      requestedAmountPaise: attempt.requestedAmountPaise,
      currency: attempt.currency,
      safeFailureMessage: attempt.safeFailureMessage,
      startedAt: attempt.startedAt.toISOString(),
      completedAt: attempt.completedAt ? attempt.completedAt.toISOString() : null,
    };
  }

  private toCustomerSafeResponse(payment: PaymentWithRelations): PaymentStatusResponseDto {
    return {
      id: payment.id,
      paymentReference: payment.paymentReference,
      orderId: payment.orderId,
      provider: payment.provider,
      paymentMethod: payment.paymentMethod,
      status: payment.status,
      currency: payment.currency,
      expectedAmountPaise: payment.expectedAmountPaise,
      capturedAmountPaise: payment.capturedAmountPaise,
      refundedAmountPaise: payment.refundedAmountPaise,
      safeFailureMessage: payment.safeFailureMessage,
      completedAt: payment.completedAt ? payment.completedAt.toISOString() : null,
      createdAt: payment.createdAt.toISOString(),
      updatedAt: payment.updatedAt.toISOString(),
      attempts: payment.attempts.map((item) => this.toCustomerAttemptDto(item)),
      statusHistory: payment.statusHistory.map((item) => ({
        previousStatus: item.previousStatus,
        newStatus: item.newStatus,
        changeSource: item.changeSource,
        reason: item.reason,
        recordedAt: item.recordedAt.toISOString(),
      })),
    };
  }

  private toPrivilegedDetailResponse(
    payment: PaymentWithRelations,
  ): PrivilegedPaymentDetailResponseDto {
    return {
      ...this.toCustomerSafeResponse(payment),
      customerId: payment.customerId,
      gatewayOrderRef: payment.gatewayOrderRef,
      gatewayPaymentRef: payment.gatewayPaymentRef,
      failureCode: payment.failureCode,
      safeMetadata: payment.safeMetadata,
      attempts: payment.attempts.map((item) => ({
        ...this.toCustomerAttemptDto(item),
        providerOrderRef: item.providerOrderRef,
        providerPaymentRef: item.providerPaymentRef,
        failureCode: item.failureCode,
        safeMetadata: item.safeMetadata,
      })),
    };
  }
}
