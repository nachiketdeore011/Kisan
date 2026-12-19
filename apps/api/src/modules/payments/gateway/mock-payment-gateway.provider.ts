import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/app.config';
import { PaymentProvider } from '../../../generated/prisma/client';
import {
  GATEWAY_NORMALIZED_STATUSES,
  type GatewayFetchPaymentRequest,
  type GatewayInitiatePaymentRequest,
  type GatewayInitiateRefundRequest,
  type GatewayVerifyPaymentRequest,
  type NormalizedGatewayRefundResponse,
  type NormalizedGatewayResponse,
  type NormalizedGatewayStatus,
  type NormalizedRefundGatewayStatus,
  type PaymentGateway,
} from './payment-gateway.interface';

export interface MockRefundFixtureBehavior {
  outcome: NormalizedRefundGatewayStatus;
  failureCode?: string;
  failureMessage?: string;
  throwError?: Error;
  overrideAmountPaise?: number;
  overrideCurrency?: string;
  overrideOriginalTransactionRef?: string | null;
  overrideProviderRefundRef?: string | null;
  isAuthoritativelyVerified?: boolean;
  rawOverride?: NormalizedGatewayRefundResponse;
}

export interface MockFixtureBehavior {
  outcome: NormalizedGatewayStatus;
  failureCode?: string;
  failureMessage?: string;
  throwError?: Error;
  overrideAmountPaise?: number;
  overrideCurrency?: string;
  providerTimestamp?: string;
}

interface RawMockPayload {
  outcome?: NormalizedGatewayStatus;
  providerOrderRef?: string | null;
  providerTransactionRef?: string | null;
  amountPaise?: number | null;
  currency?: string;
  failureCode?: string | null;
  failureMessage?: string | null;
  providerTimestamp?: string | null;
  isAuthoritativelyVerified?: boolean;
}

/**
 * Development and automated-testing payment gateway implementation.
 * Strictly prohibited in production environments.
 */
export class MockPaymentGatewayProvider implements PaymentGateway {
  readonly provider = PaymentProvider.MOCK;

  private readonly fixturesByKey = new Map<string, MockFixtureBehavior>();
  private readonly refundFixturesByKey = new Map<string, MockRefundFixtureBehavior>();
  private defaultOutcome: NormalizedGatewayStatus;

  constructor(private readonly configService: ConfigService) {
    const appCfg = this.configService.get<AppConfig>('app');
    if (appCfg?.environment === 'production') {
      throw new Error('MockPaymentGatewayProvider cannot be instantiated in production.');
    }

    this.defaultOutcome = appCfg?.mockPaymentDefaultOutcome ?? 'CREATED';
  }

  setFixtureBehavior(referenceOrIdempotencyKey: string, behavior: MockFixtureBehavior): void {
    this.fixturesByKey.set(referenceOrIdempotencyKey, behavior);
  }

  clearFixtureBehaviors(): void {
    this.fixturesByKey.clear();
    this.refundFixturesByKey.clear();
  }

  setRefundFixtureBehavior(
    referenceOrIdempotencyKey: string,
    behavior: MockRefundFixtureBehavior,
  ): void {
    this.refundFixturesByKey.set(referenceOrIdempotencyKey, behavior);
  }

  setDefaultOutcome(outcome: NormalizedGatewayStatus): void {
    this.defaultOutcome = outcome;
  }

  async initiatePayment(
    request: GatewayInitiatePaymentRequest,
  ): Promise<NormalizedGatewayResponse> {
    const fixture =
      (request.idempotencyKey ? this.fixturesByKey.get(request.idempotencyKey) : undefined) ??
      this.fixturesByKey.get(request.paymentReference) ??
      this.fixturesByKey.get(request.paymentAttemptId);

    if (fixture?.throwError) {
      throw fixture.throwError;
    }

    const outcome = fixture?.outcome ?? this.defaultOutcome;
    const providerOrderRef =
      request.providerOrderRef ?? `mock_ord_${request.paymentReference}_a${request.attemptNumber}`;
    const providerTransactionRef =
      outcome === 'FAILED' || outcome === 'EXPIRED' || outcome === 'CANCELLED'
        ? null
        : `mock_txn_${request.paymentReference}_a${request.attemptNumber}`;

    return this.normalizeResponse({
      outcome,
      providerOrderRef,
      providerTransactionRef,
      amountPaise: fixture?.overrideAmountPaise ?? request.amountPaise,
      currency: fixture?.overrideCurrency ?? request.currency,
      failureCode:
        fixture?.failureCode ??
        (outcome === 'FAILED'
          ? 'MOCK_PAYMENT_FAILED'
          : outcome === 'EXPIRED'
            ? 'MOCK_PAYMENT_EXPIRED'
            : outcome === 'CANCELLED'
              ? 'MOCK_PAYMENT_CANCELLED'
              : null),
      failureMessage:
        fixture?.failureMessage ??
        (outcome === 'FAILED'
          ? 'Simulated mock payment failure.'
          : outcome === 'EXPIRED'
            ? 'Simulated mock payment session expired.'
            : outcome === 'CANCELLED'
              ? 'Simulated mock payment cancelled.'
              : null),
      providerTimestamp: fixture?.providerTimestamp ?? new Date().toISOString(),
      // Initiation responses are never treated as authoritative payment verification.
      isAuthoritativelyVerified: false,
    });
  }

  async fetchPayment(request: GatewayFetchPaymentRequest): Promise<NormalizedGatewayResponse> {
    const fixture =
      this.fixturesByKey.get(request.paymentAttemptId) ??
      (request.providerTransactionRef
        ? this.fixturesByKey.get(request.providerTransactionRef)
        : undefined) ??
      (request.providerOrderRef ? this.fixturesByKey.get(request.providerOrderRef) : undefined);

    if (fixture?.throwError) {
      throw fixture.throwError;
    }

    const outcome = fixture?.outcome ?? 'PENDING';
    return this.normalizeResponse({
      outcome,
      providerOrderRef: request.providerOrderRef,
      providerTransactionRef: request.providerTransactionRef,
      amountPaise: fixture?.overrideAmountPaise ?? null,
      currency: fixture?.overrideCurrency ?? 'INR',
      failureCode: fixture?.failureCode ?? null,
      failureMessage: fixture?.failureMessage ?? null,
      providerTimestamp: fixture?.providerTimestamp ?? new Date().toISOString(),
      isAuthoritativelyVerified: false,
    });
  }

  async verifyPayment(request: GatewayVerifyPaymentRequest): Promise<NormalizedGatewayResponse> {
    const fixture =
      this.fixturesByKey.get(request.paymentAttemptId) ??
      (request.providerTransactionRef
        ? this.fixturesByKey.get(request.providerTransactionRef)
        : undefined);

    if (fixture?.throwError) {
      throw fixture.throwError;
    }

    const outcome = fixture?.outcome ?? 'SUCCESS';
    const isVerifiedSuccess =
      outcome === 'SUCCESS' &&
      Boolean(request.providerTransactionRef) &&
      (fixture?.overrideAmountPaise ?? request.expectedAmountPaise) ===
        request.expectedAmountPaise &&
      (fixture?.overrideCurrency ?? request.expectedCurrency) === request.expectedCurrency;

    return this.normalizeResponse({
      outcome,
      providerOrderRef: request.providerOrderRef,
      providerTransactionRef: request.providerTransactionRef,
      amountPaise: fixture?.overrideAmountPaise ?? request.expectedAmountPaise,
      currency: fixture?.overrideCurrency ?? request.expectedCurrency,
      failureCode: fixture?.failureCode ?? (outcome === 'FAILED' ? 'MOCK_VERIFY_FAILED' : null),
      failureMessage:
        fixture?.failureMessage ?? (outcome === 'FAILED' ? 'Simulated verification failed.' : null),
      providerTimestamp: fixture?.providerTimestamp ?? new Date().toISOString(),
      isAuthoritativelyVerified: isVerifiedSuccess,
    });
  }

  normalizeResponse(rawOutcome: unknown): NormalizedGatewayResponse {
    if (typeof rawOutcome !== 'object' || rawOutcome === null) {
      throw new Error('Mock payment gateway received invalid raw payload.');
    }

    const payload = rawOutcome as RawMockPayload;
    const normalizedStatus = payload.outcome ?? 'PENDING';
    if (!GATEWAY_NORMALIZED_STATUSES.includes(normalizedStatus)) {
      throw new Error(`Unsupported mock payment status: ${String(normalizedStatus)}`);
    }

    return {
      provider: this.provider,
      providerOrderRef: payload.providerOrderRef ?? null,
      providerTransactionRef: payload.providerTransactionRef ?? null,
      normalizedStatus,
      amountPaise: payload.amountPaise ?? null,
      currency: payload.currency ?? 'INR',
      safeFailureCode: payload.failureCode ?? null,
      safeFailureMessage: payload.failureMessage ?? null,
      providerTimestamp: payload.providerTimestamp ?? null,
      isAuthoritativelyVerified: Boolean(payload.isAuthoritativelyVerified),
    };
  }

  async initiateRefund(
    request: GatewayInitiateRefundRequest,
  ): Promise<NormalizedGatewayRefundResponse> {
    const fixture =
      this.refundFixturesByKey.get(request.idempotencyKey) ??
      this.refundFixturesByKey.get(request.refundReference) ??
      this.refundFixturesByKey.get(request.refundAttemptId);

    if (fixture?.throwError) {
      throw fixture.throwError;
    }

    if (fixture?.rawOverride !== undefined) {
      return fixture.rawOverride;
    }

    const outcome = fixture?.outcome ?? 'SUCCEEDED';
    const defaultRefundRef =
      outcome === 'FAILED'
        ? null
        : `mock_rfnd_${request.refundReference}_a${request.attemptNumber}`;

    return {
      provider: this.provider,
      originalProviderTransactionRef:
        fixture?.overrideOriginalTransactionRef !== undefined
          ? fixture.overrideOriginalTransactionRef
          : request.originalProviderTransactionRef,
      providerRefundRef:
        fixture?.overrideProviderRefundRef !== undefined
          ? fixture.overrideProviderRefundRef
          : defaultRefundRef,
      normalizedStatus: outcome,
      amountPaise: fixture?.overrideAmountPaise ?? request.amountPaise,
      currency: fixture?.overrideCurrency ?? request.currency,
      safeFailureCode: fixture?.failureCode ?? (outcome === 'FAILED' ? 'MOCK_REFUND_FAILED' : null),
      safeFailureMessage:
        fixture?.failureMessage ??
        (outcome === 'FAILED' ? 'Simulated mock refund processing failure.' : null),
      providerTimestamp: new Date().toISOString(),
      isAuthoritativelyVerified:
        fixture?.isAuthoritativelyVerified !== undefined
          ? fixture.isAuthoritativelyVerified
          : outcome === 'SUCCEEDED',
    };
  }
}
