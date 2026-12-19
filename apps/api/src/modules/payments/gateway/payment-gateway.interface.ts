import type { PaymentMethod, PaymentProvider } from '../../../generated/prisma/client';

export const GATEWAY_NORMALIZED_STATUSES = [
  'CREATED',
  'PENDING',
  'SUCCESS',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
] as const;

export type NormalizedGatewayStatus = (typeof GATEWAY_NORMALIZED_STATUSES)[number];

export interface GatewayInitiatePaymentRequest {
  internalPaymentId: string;
  paymentReference: string;
  paymentAttemptId: string;
  attemptNumber: number;
  orderId: string;
  orderNumber: string;
  amountPaise: number;
  currency: 'INR';
  paymentMethod: PaymentMethod | null;
  idempotencyKey: string | null;
  providerOrderRef?: string | null;
}

export interface GatewayFetchPaymentRequest {
  internalPaymentId: string;
  paymentAttemptId: string;
  providerOrderRef: string | null;
  providerTransactionRef: string | null;
}

export interface GatewayVerifyPaymentRequest {
  internalPaymentId: string;
  paymentAttemptId: string;
  expectedAmountPaise: number;
  expectedCurrency: 'INR';
  providerOrderRef: string | null;
  providerTransactionRef: string | null;
  verificationPayload?: Record<string, string>;
}

export interface NormalizedGatewayResponse {
  provider: PaymentProvider;
  providerOrderRef: string | null;
  providerTransactionRef: string | null;
  normalizedStatus: NormalizedGatewayStatus;
  amountPaise: number | null;
  currency: string;
  safeFailureCode: string | null;
  safeFailureMessage: string | null;
  providerTimestamp: string | null;
  isAuthoritativelyVerified: boolean;
}

export const REFUND_GATEWAY_NORMALIZED_STATUSES = ['PENDING', 'SUCCEEDED', 'FAILED'] as const;
export type NormalizedRefundGatewayStatus = (typeof REFUND_GATEWAY_NORMALIZED_STATUSES)[number];

export interface GatewayInitiateRefundRequest {
  internalRefundId: string;
  refundReference: string;
  refundAttemptId: string;
  attemptNumber: number;
  internalPaymentId: string;
  originalProviderTransactionRef: string;
  originalProviderOrderRef: string | null;
  amountPaise: number;
  currency: 'INR';
  idempotencyKey: string;
}

export interface NormalizedGatewayRefundResponse {
  provider: PaymentProvider;
  originalProviderTransactionRef: string | null;
  providerRefundRef: string | null;
  normalizedStatus: NormalizedRefundGatewayStatus;
  amountPaise: number | null;
  currency: string;
  safeFailureCode: string | null;
  safeFailureMessage: string | null;
  providerTimestamp: string | null;
  isAuthoritativelyVerified: boolean;
}

export interface GatewayFetchRefundRequest {
  internalRefundId: string;
  originalProviderOrderRef: string | null;
  originalProviderTransactionRef: string | null;
  providerRefundRef: string;
}

export interface PaymentGateway {
  readonly provider: PaymentProvider;
  initiatePayment(request: GatewayInitiatePaymentRequest): Promise<NormalizedGatewayResponse>;
  fetchPayment(request: GatewayFetchPaymentRequest): Promise<NormalizedGatewayResponse>;
  verifyPayment(request: GatewayVerifyPaymentRequest): Promise<NormalizedGatewayResponse>;
  normalizeResponse(rawOutcome: unknown): NormalizedGatewayResponse;
  initiateRefund(request: GatewayInitiateRefundRequest): Promise<NormalizedGatewayRefundResponse>;
  fetchRefund?(request: GatewayFetchRefundRequest): Promise<NormalizedGatewayRefundResponse>;
}

export const PAYMENT_GATEWAY_PROVIDERS = Symbol('PAYMENT_GATEWAY_PROVIDERS');
