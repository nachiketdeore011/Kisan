import type { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/app.config';
import { PaymentProvider } from '../../../generated/prisma/client';
import type {
  GatewayFetchPaymentRequest,
  GatewayFetchRefundRequest,
  GatewayInitiatePaymentRequest,
  GatewayInitiateRefundRequest,
  GatewayVerifyPaymentRequest,
  NormalizedGatewayRefundResponse,
  NormalizedGatewayResponse,
  NormalizedGatewayStatus,
  NormalizedRefundGatewayStatus,
  PaymentGateway,
} from './payment-gateway.interface';

interface CashfreeOrderResponse {
  order_id: string;
  cf_order_id?: string | number;
  order_amount: number;
  order_currency: string;
  order_status: string;
  payment_session_id?: string;
  created_at?: string;
}

interface CashfreePaymentResponse {
  cf_payment_id: string | number;
  order_id: string;
  payment_amount: number;
  payment_currency: string;
  payment_status: string;
  payment_message?: string | null;
  error_details?: { error_code?: string; error_description?: string } | null;
  payment_time?: string;
}

interface CashfreeRefundResponse {
  cf_refund_id?: string | number;
  refund_id: string;
  order_id: string;
  refund_amount: number;
  refund_currency: string;
  refund_status: string;
  status_description?: string;
  created_at?: string;
}

function rupeesToPaise(amount: number): number {
  return Math.round(amount * 100);
}

/**
 * Cashfree PG REST API adapter (version 2023-08-01).
 * Uses Node's built-in fetch; never logs secret keys or raw card data.
 */
export class CashfreePaymentGatewayProvider implements PaymentGateway {
  readonly provider = PaymentProvider.CASHFREE;

  constructor(private readonly configService: ConfigService) {}

  private getSettings() {
    const appCfg = this.configService.get<AppConfig>('app');
    const appId = appCfg?.cashfree?.appId;
    const secretKey = appCfg?.cashfree?.secretKey;
    const apiVersion = appCfg?.cashfree?.apiVersion ?? '2023-08-01';
    const baseUrl = (
      appCfg?.cashfree?.apiBaseUrl ??
      (appCfg?.paymentMode === 'PRODUCTION'
        ? 'https://api.cashfree.com/pg'
        : 'https://sandbox.cashfree.com/pg')
    ).replace(/\/+$/, '');
    const returnUrl = appCfg?.cashfree?.returnUrl;
    const timeoutMs = appCfg?.paymentHttpTimeoutMs ?? 10_000;

    if (!appId || !secretKey) {
      throw new Error(
        'Cashfree credentials (CASHFREE_APP_ID, CASHFREE_SECRET_KEY) are not configured.',
      );
    }

    return { appId, secretKey, apiVersion, baseUrl, returnUrl, timeoutMs };
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const { appId, secretKey, apiVersion, baseUrl, timeoutMs } = this.getSettings();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'x-client-id': appId,
          'x-client-secret': secretKey,
          'x-api-version': apiVersion,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as {
          code?: string;
          message?: string;
        } | null;
        const code = errBody?.code ?? `HTTP_${response.status}`;
        const desc = errBody?.message ?? `Cashfree request failed (${response.status})`;
        const err = new Error(`Cashfree API error [${code}]: ${desc}`);
        err.name = response.status >= 500 ? 'CashfreeTransientError' : 'CashfreeApiError';
        throw err;
      }

      return (await response.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  }

  async initiatePayment(
    request: GatewayInitiatePaymentRequest,
  ): Promise<NormalizedGatewayResponse> {
    const { returnUrl } = this.getSettings();
    const order = await this.request<CashfreeOrderResponse>('POST', '/orders', {
      order_id: request.providerOrderRef ?? request.paymentReference,
      order_amount: Number((request.amountPaise / 100).toFixed(2)),
      order_currency: request.currency,
      customer_details: {
        customer_id: request.orderId,
      },
      ...(returnUrl ? { order_meta: { return_url: returnUrl } } : {}),
      order_tags: {
        internalPaymentId: request.internalPaymentId,
        orderNumber: request.orderNumber,
      },
    });

    return {
      provider: PaymentProvider.CASHFREE,
      providerOrderRef: order.order_id,
      providerTransactionRef: order.cf_order_id ? String(order.cf_order_id) : null,
      normalizedStatus: this.mapOrderStatus(order.order_status),
      amountPaise: rupeesToPaise(order.order_amount),
      currency: order.order_currency,
      safeFailureCode: null,
      safeFailureMessage: null,
      providerTimestamp: order.created_at ?? new Date().toISOString(),
      isAuthoritativelyVerified: false,
    };
  }

  async fetchPayment(request: GatewayFetchPaymentRequest): Promise<NormalizedGatewayResponse> {
    if (!request.providerOrderRef) {
      return {
        provider: PaymentProvider.CASHFREE,
        providerOrderRef: null,
        providerTransactionRef: request.providerTransactionRef,
        normalizedStatus: 'PENDING',
        amountPaise: null,
        currency: 'INR',
        safeFailureCode: null,
        safeFailureMessage: null,
        providerTimestamp: null,
        isAuthoritativelyVerified: false,
      };
    }

    const payments = await this.request<CashfreePaymentResponse[]>(
      'GET',
      `/orders/${encodeURIComponent(request.providerOrderRef)}/payments`,
    );

    const payment =
      payments.find((p) => p.payment_status === 'SUCCESS') ?? payments[payments.length - 1];

    if (!payment) {
      return {
        provider: PaymentProvider.CASHFREE,
        providerOrderRef: request.providerOrderRef,
        providerTransactionRef: null,
        normalizedStatus: 'PENDING',
        amountPaise: null,
        currency: 'INR',
        safeFailureCode: null,
        safeFailureMessage: null,
        providerTimestamp: null,
        isAuthoritativelyVerified: false,
      };
    }

    return this.toNormalizedPayment(payment);
  }

  async verifyPayment(request: GatewayVerifyPaymentRequest): Promise<NormalizedGatewayResponse> {
    return this.fetchPayment({
      internalPaymentId: request.internalPaymentId,
      paymentAttemptId: request.paymentAttemptId,
      providerOrderRef: request.providerOrderRef,
      providerTransactionRef: request.providerTransactionRef,
    });
  }

  async initiateRefund(
    request: GatewayInitiateRefundRequest,
  ): Promise<NormalizedGatewayRefundResponse> {
    const orderId = request.originalProviderOrderRef;
    if (!orderId) {
      throw new Error('Cashfree refund requires originalProviderOrderRef.');
    }

    const refund = await this.request<CashfreeRefundResponse>(
      'POST',
      `/orders/${encodeURIComponent(orderId)}/refunds`,
      {
        refund_id: request.refundReference,
        refund_amount: Number((request.amountPaise / 100).toFixed(2)),
        refund_note: `Refund ${request.refundReference}`,
      },
    );

    return this.toNormalizedRefund(refund, request.originalProviderTransactionRef);
  }

  async fetchRefund(
    request: GatewayFetchRefundRequest,
  ): Promise<NormalizedGatewayRefundResponse> {
    if (!request.originalProviderOrderRef) {
      throw new Error('Cashfree fetchRefund requires originalProviderOrderRef.');
    }
    const refund = await this.request<CashfreeRefundResponse>(
      'GET',
      `/orders/${encodeURIComponent(request.originalProviderOrderRef)}/refunds/${encodeURIComponent(request.providerRefundRef)}`,
    );
    return this.toNormalizedRefund(refund, request.originalProviderTransactionRef);
  }

  normalizeResponse(rawOutcome: unknown): NormalizedGatewayResponse {
    const data = (rawOutcome ?? {}) as Partial<CashfreePaymentResponse>;
    const normalizedStatus = this.mapPaymentStatus(data.payment_status ?? 'PENDING');
    return {
      provider: PaymentProvider.CASHFREE,
      providerOrderRef: data.order_id ?? null,
      providerTransactionRef: data.cf_payment_id !== undefined ? String(data.cf_payment_id) : null,
      normalizedStatus,
      amountPaise: typeof data.payment_amount === 'number' ? rupeesToPaise(data.payment_amount) : null,
      currency: data.payment_currency ?? 'INR',
      safeFailureCode: data.error_details?.error_code ?? null,
      safeFailureMessage: data.error_details?.error_description ?? data.payment_message ?? null,
      providerTimestamp: data.payment_time ?? null,
      isAuthoritativelyVerified: normalizedStatus === 'SUCCESS',
    };
  }

  private mapOrderStatus(status: string): NormalizedGatewayStatus {
    switch (status.toUpperCase()) {
      case 'PAID':
        return 'SUCCESS';
      case 'EXPIRED':
        return 'EXPIRED';
      case 'TERMINATED':
      case 'CANCELLED':
        return 'CANCELLED';
      default:
        return 'CREATED';
    }
  }

  private mapPaymentStatus(status: string): NormalizedGatewayStatus {
    switch (status.toUpperCase()) {
      case 'SUCCESS':
        return 'SUCCESS';
      case 'FAILED':
      case 'CANCELLED':
        return 'FAILED';
      case 'USER_DROPPED':
      case 'VOID':
        return 'EXPIRED';
      default:
        return 'PENDING';
    }
  }

  private mapRefundStatus(status: string): NormalizedRefundGatewayStatus {
    switch (status.toUpperCase()) {
      case 'SUCCESS':
        return 'SUCCEEDED';
      case 'CANCELLED':
        return 'FAILED';
      default:
        return 'PENDING';
    }
  }

  private toNormalizedPayment(payment: CashfreePaymentResponse): NormalizedGatewayResponse {
    const normalizedStatus = this.mapPaymentStatus(payment.payment_status);
    return {
      provider: PaymentProvider.CASHFREE,
      providerOrderRef: payment.order_id,
      providerTransactionRef: String(payment.cf_payment_id),
      normalizedStatus,
      amountPaise: rupeesToPaise(payment.payment_amount),
      currency: payment.payment_currency,
      safeFailureCode: payment.error_details?.error_code ?? null,
      safeFailureMessage:
        payment.error_details?.error_description ?? payment.payment_message ?? null,
      providerTimestamp: payment.payment_time ?? null,
      isAuthoritativelyVerified: normalizedStatus === 'SUCCESS',
    };
  }

  private toNormalizedRefund(
    refund: CashfreeRefundResponse,
    originalPaymentRef: string | null,
  ): NormalizedGatewayRefundResponse {
    const normalizedStatus = this.mapRefundStatus(refund.refund_status);
    return {
      provider: PaymentProvider.CASHFREE,
      originalProviderTransactionRef: originalPaymentRef,
      providerRefundRef: refund.cf_refund_id ? String(refund.cf_refund_id) : refund.refund_id,
      normalizedStatus,
      amountPaise: rupeesToPaise(refund.refund_amount),
      currency: refund.refund_currency,
      safeFailureCode: normalizedStatus === 'FAILED' ? 'REFUND_FAILED' : null,
      safeFailureMessage:
        normalizedStatus === 'FAILED'
          ? (refund.status_description ?? 'Cashfree reported refund failure')
          : null,
      providerTimestamp: refund.created_at ?? null,
      isAuthoritativelyVerified: normalizedStatus === 'SUCCEEDED',
    };
  }
}
