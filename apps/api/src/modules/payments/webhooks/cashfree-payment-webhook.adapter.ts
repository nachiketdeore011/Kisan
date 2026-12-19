import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { AppException } from '../../../common/exceptions/app.exception';
import type { AppConfig } from '../../../config/app.config';
import { PaymentProvider } from '../../../generated/prisma/client';
import type {
  NormalizedWebhookEvent,
  NormalizedWebhookOutcome,
  PaymentWebhookAdapter,
} from './payment-webhook.interface';

const EVENT_TYPE_TO_OUTCOME: Record<string, NormalizedWebhookOutcome> = {
  PAYMENT_SUCCESS_WEBHOOK: 'SUCCESS',
  PAYMENT_FAILED_WEBHOOK: 'FAILED',
  PAYMENT_USER_DROPPED_WEBHOOK: 'EXPIRED',
};

/**
 * Cashfree PG webhook adapter (API v2023-08-01).
 * Signature: base64 HMAC-SHA256 of `${x-webhook-timestamp}${rawBody}` using
 * CASHFREE_WEBHOOK_SECRET (or CASHFREE_SECRET_KEY), supplied in `x-webhook-signature`.
 */
export class CashfreePaymentWebhookAdapter implements PaymentWebhookAdapter {
  readonly provider = PaymentProvider.CASHFREE;
  readonly wireProviderId = 'cashfree';

  constructor(private readonly configService: ConfigService) {}

  verifySignature(rawBody: Buffer, headers: IncomingHttpHeaders): void {
    const appCfg = this.configService.get<AppConfig>('app');
    const secret = appCfg?.cashfree?.webhookSecret ?? appCfg?.cashfree?.secretKey;
    if (!secret) {
      throw new AppException(
        'Webhook could not be accepted at this time',
        HttpStatus.SERVICE_UNAVAILABLE,
        'WEBHOOK_TEMPORARILY_UNAVAILABLE',
      );
    }

    const rawTimestamp = this.readHeader(headers, 'x-webhook-timestamp');
    const rawSignature = this.readHeader(headers, 'x-webhook-signature');

    if (!rawTimestamp || !rawSignature) {
      throw new AppException(
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_INVALID',
      );
    }

    const timestampSeconds = Number(rawTimestamp);
    if (!Number.isFinite(timestampSeconds) || timestampSeconds <= 0) {
      throw new AppException(
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_INVALID',
      );
    }
    const toleranceSeconds =
      appCfg?.paymentWebhookReplayToleranceSeconds ??
      appCfg?.paymentMockWebhookToleranceSeconds ??
      300;
    if (Math.abs(Date.now() / 1000 - timestampSeconds) > toleranceSeconds) {
      throw new AppException(
        'Webhook replay window has expired',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_REPLAY_INVALID',
      );
    }

    const signedPayload = `${rawTimestamp}${rawBody.toString('utf8')}`;
    const expected = createHmac('sha256', secret).update(signedPayload, 'utf8').digest('base64');

    const providedBuf = Buffer.from(rawSignature, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');

    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      throw new AppException(
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_INVALID',
      );
    }
  }

  parseAndNormalize(rawBody: Buffer, headers: IncomingHttpHeaders): NormalizedWebhookEvent {
    let parsed: Record<string, unknown>;
    try {
      const value = JSON.parse(rawBody.toString('utf8')) as unknown;
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Not an object');
      }
      parsed = value as Record<string, unknown>;
    } catch {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    const eventType = typeof parsed.type === 'string' ? parsed.type.trim() : '';
    if (!eventType) {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    const data = (parsed.data ?? {}) as Record<string, unknown>;
    const order = (data.order ?? {}) as Record<string, unknown>;
    const payment = (data.payment ?? {}) as Record<string, unknown>;

    const providerOrderId = typeof order.order_id === 'string' ? order.order_id : undefined;
    const providerPaymentId =
      payment.cf_payment_id !== undefined ? String(payment.cf_payment_id) : undefined;
    const amountPaise =
      typeof payment.payment_amount === 'number'
        ? Math.round(payment.payment_amount * 100)
        : typeof order.order_amount === 'number'
          ? Math.round(order.order_amount * 100)
          : undefined;
    const currency =
      typeof payment.payment_currency === 'string'
        ? payment.payment_currency
        : typeof order.order_currency === 'string'
          ? order.order_currency
          : undefined;

    const occurredAt =
      typeof parsed.event_time === 'string' ? parsed.event_time : new Date().toISOString();

    const providerEventId =
      this.readHeader(headers, 'x-idempotency-key') ??
      createHash('sha256').update(rawBody).digest('hex');

    const normalizedOutcome = EVENT_TYPE_TO_OUTCOME[eventType];

    return {
      provider: PaymentProvider.CASHFREE,
      wireProviderId: this.wireProviderId,
      providerEventId,
      eventType,
      occurredAt,
      supported: Boolean(normalizedOutcome),
      ...(normalizedOutcome
        ? { normalizedOutcome }
        : { unsupportedReason: `Unsupported Cashfree event: ${eventType}` }),
      providerOrderId,
      providerPaymentId,
      amountPaise,
      currency,
      sanitizedEventData: {
        eventType,
        hasOrder: Boolean(order.order_id),
        hasPayment: payment.cf_payment_id !== undefined,
      },
    };
  }

  private readHeader(headers: IncomingHttpHeaders, name: string): string | undefined {
    const value = headers[name.toLowerCase()];
    if (Array.isArray(value)) {
      return value[0]?.trim() || undefined;
    }
    return typeof value === 'string' ? value.trim() || undefined : undefined;
  }
}
