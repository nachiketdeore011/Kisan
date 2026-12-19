import { createHmac, timingSafeEqual } from 'node:crypto';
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

interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created_at?: number;
}

interface RazorpayPaymentResponse {
  id: string;
  order_id?: string | null;
  amount: number;
  currency: string;
  status: string;
  error_code?: string | null;
  error_description?: string | null;
  created_at?: number;
}

interface RazorpayRefundResponse {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: string;
  created_at?: number;
}

/**
 * Razorpay REST API adapter (https://api.razorpay.com/v1).
 * Uses Node's built-in fetch and HMAC-SHA256; never logs secret keys or raw card data.
 */
export class RazorpayPaymentGatewayProvider implements PaymentGateway {
  readonly provider = PaymentProvider.RAZORPAY;

  constructor(private readonly configService: ConfigService) {}

  private getSettings() {
    const appCfg = this.configService.get<AppConfig>('app');
    const keyId = appCfg?.razorpay?.keyId;
    const keySecret = appCfg?.razorpay?.keySecret;
    const baseUrl = (appCfg?.razorpay?.apiBaseUrl ?? 'https://api.razorpay.com/v1').replace(
      /\/+$/,
      '',
    );
    const timeoutMs = appCfg?.paymentHttpTimeoutMs ?? 10_000;

    if (!keyId || !keySecret) {
      throw new Error('Razorpay credentials (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET) are not configured.');
    }

    return { keyId, keySecret, baseUrl, timeoutMs };
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
  ): Promise<T> {
    const { keyId, keySecret, baseUrl, timeoutMs } = this.getSettings();
    const authHeader = `Basic ${Buffer.from(`${keyId}:${keySecret}`, 'utf8').toString('base64')}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: authHeader,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = (await response.json().catch(() => null)) as {
          error?: { code?: string; description?: string };
        } | null;
        const code = errBody?.error?.code ?? `HTTP_${response.status}`;
        const desc = errBody?.error?.description ?? `Razorpay request failed (${response.status})`;
        const err = new Error(`Razorpay API error [${code}]: ${desc}`);
        err.name = response.status >= 500 ? 'RazorpayTransientError' : 'RazorpayApiError';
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
    const order = await this.request<RazorpayOrderResponse>('POST', '/orders', {
      amount: request.amountPaise,
      currency: request.currency,
      receipt: request.paymentReference.slice(0, 40),
      notes: {
        internalPaymentId: request.internalPaymentId,
        paymentAttemptId: request.paymentAttemptId,
        orderId: request.orderId,
        orderNumber: request.orderNumber,
      },
    });

    return {
      provider: PaymentProvider.RAZORPAY,
      providerOrderRef: order.id,
      providerTransactionRef: null,
      normalizedStatus: this.mapOrderStatus(order.status),
      amountPaise: order.amount,
      currency: order.currency,
      safeFailureCode: null,
      safeFailureMessage: null,
      providerTimestamp: order.created_at
        ? new Date(order.created_at * 1000).toISOString()
        : new Date().toISOString(),
      isAuthoritativelyVerified: false,
    };
  }

  async fetchPayment(request: GatewayFetchPaymentRequest): Promise<NormalizedGatewayResponse> {
    let payment: RazorpayPaymentResponse | undefined;

    if (request.providerTransactionRef) {
      payment = await this.request<RazorpayPaymentResponse>(
        'GET',
        `/payments/${encodeURIComponent(request.providerTransactionRef)}`,
      );
    } else if (request.providerOrderRef) {
      const list = await this.request<{ items?: RazorpayPaymentResponse[] }>(
        'GET',
        `/orders/${encodeURIComponent(request.providerOrderRef)}/payments`,
      );
      const items = list.items ?? [];
      // Prefer captured payment, otherwise latest payment attempt.
      payment = items.find((p) => p.status === 'captured') ?? items[items.length - 1];
    }

    if (!payment) {
      return {
        provider: PaymentProvider.RAZORPAY,
        providerOrderRef: request.providerOrderRef,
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

    return this.toNormalizedPayment(payment, request.providerOrderRef);
  }

  async verifyPayment(request: GatewayVerifyPaymentRequest): Promise<NormalizedGatewayResponse> {
    const { keySecret } = this.getSettings();
    const orderId = request.verificationPayload?.razorpay_order_id ?? request.providerOrderRef;
    const paymentId =
      request.verificationPayload?.razorpay_payment_id ?? request.providerTransactionRef;
    const signature = request.verificationPayload?.razorpay_signature;

    if (orderId && paymentId && signature) {
      const expected = createHmac('sha256', keySecret)
        .update(`${orderId}|${paymentId}`, 'utf8')
        .digest('hex');
      const a = Buffer.from(signature.trim().toLowerCase(), 'utf8');
      const b = Buffer.from(expected.toLowerCase(), 'utf8');
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return {
          provider: PaymentProvider.RAZORPAY,
          providerOrderRef: orderId,
          providerTransactionRef: paymentId,
          normalizedStatus: 'FAILED',
          amountPaise: null,
          currency: request.expectedCurrency,
          safeFailureCode: 'SIGNATURE_MISMATCH',
          safeFailureMessage: 'Payment signature verification failed',
          providerTimestamp: new Date().toISOString(),
          isAuthoritativelyVerified: false,
        };
      }
    }

    // Always confirm final payment state from Razorpay's API rather than trusting client payload alone.
    return this.fetchPayment({
      internalPaymentId: request.internalPaymentId,
      paymentAttemptId: request.paymentAttemptId,
      providerOrderRef: orderId ?? null,
      providerTransactionRef: paymentId ?? null,
    });
  }

  async initiateRefund(
    request: GatewayInitiateRefundRequest,
  ): Promise<NormalizedGatewayRefundResponse> {
    const refund = await this.request<RazorpayRefundResponse>(
      'POST',
      `/payments/${encodeURIComponent(request.originalProviderTransactionRef)}/refund`,
      {
        amount: request.amountPaise,
        speed: 'normal',
        receipt: request.refundReference.slice(0, 40),
        notes: {
          internalRefundId: request.internalRefundId,
          refundAttemptId: request.refundAttemptId,
          idempotencyKey: request.idempotencyKey.slice(0, 128),
        },
      },
    );

    return this.toNormalizedRefund(refund);
  }

  async fetchRefund(
    request: GatewayFetchRefundRequest,
  ): Promise<NormalizedGatewayRefundResponse> {
    const refund = await this.request<RazorpayRefundResponse>(
      'GET',
      `/refunds/${encodeURIComponent(request.providerRefundRef)}`,
    );
    return this.toNormalizedRefund(refund);
  }

  normalizeResponse(rawOutcome: unknown): NormalizedGatewayResponse {
    const data = (rawOutcome ?? {}) as Partial<RazorpayPaymentResponse>;
    return {
      provider: PaymentProvider.RAZORPAY,
      providerOrderRef: data.order_id ?? null,
      providerTransactionRef: data.id ?? null,
      normalizedStatus: this.mapPaymentStatus(data.status ?? 'created'),
      amountPaise: typeof data.amount === 'number' ? data.amount : null,
      currency: data.currency ?? 'INR',
      safeFailureCode: data.error_code ?? null,
      safeFailureMessage: data.error_description ?? null,
      providerTimestamp: data.created_at ? new Date(data.created_at * 1000).toISOString() : null,
      isAuthoritativelyVerified: data.status === 'captured',
    };
  }

  private mapOrderStatus(status: string): NormalizedGatewayStatus {
    switch (status.toLowerCase()) {
      case 'paid':
        return 'SUCCESS';
      case 'attempted':
        return 'PENDING';
      default:
        return 'CREATED';
    }
  }

  private mapPaymentStatus(status: string): NormalizedGatewayStatus {
    switch (status.toLowerCase()) {
      case 'captured':
        return 'SUCCESS';
      case 'authorized':
      case 'created':
        return 'PENDING';
      case 'failed':
        return 'FAILED';
      default:
        return 'PENDING';
    }
  }

  private mapRefundStatus(status: string): NormalizedRefundGatewayStatus {
    switch (status.toLowerCase()) {
      case 'processed':
        return 'SUCCEEDED';
      case 'failed':
        return 'FAILED';
      default:
        return 'PENDING';
    }
  }

  private toNormalizedPayment(
    payment: RazorpayPaymentResponse,
    fallbackOrderRef: string | null,
  ): NormalizedGatewayResponse {
    const normalizedStatus = this.mapPaymentStatus(payment.status);
    return {
      provider: PaymentProvider.RAZORPAY,
      providerOrderRef: payment.order_id ?? fallbackOrderRef,
      providerTransactionRef: payment.id,
      normalizedStatus,
      amountPaise: payment.amount,
      currency: payment.currency,
      safeFailureCode: payment.error_code ?? null,
      safeFailureMessage: payment.error_description ?? null,
      providerTimestamp: payment.created_at
        ? new Date(payment.created_at * 1000).toISOString()
        : null,
      isAuthoritativelyVerified: normalizedStatus === 'SUCCESS',
    };
  }

  private toNormalizedRefund(refund: RazorpayRefundResponse): NormalizedGatewayRefundResponse {
    const normalizedStatus = this.mapRefundStatus(refund.status);
    return {
      provider: PaymentProvider.RAZORPAY,
      originalProviderTransactionRef: refund.payment_id,
      providerRefundRef: refund.id,
      normalizedStatus,
      amountPaise: refund.amount,
      currency: refund.currency,
      safeFailureCode: normalizedStatus === 'FAILED' ? 'REFUND_FAILED' : null,
      safeFailureMessage: normalizedStatus === 'FAILED' ? 'Razorpay reported refund failure' : null,
      providerTimestamp: refund.created_at
        ? new Date(refund.created_at * 1000).toISOString()
        : null,
      isAuthoritativelyVerified: normalizedStatus === 'SUCCEEDED',
    };
  }
}
