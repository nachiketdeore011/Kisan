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
  'payment.captured': 'SUCCESS',
  'order.paid': 'SUCCESS',
  'payment.authorized': 'PENDING',
  'payment.failed': 'FAILED',
};

/**
 * Razorpay webhook adapter.
 * Signature: hex HMAC-SHA256 of the unmodified raw request body using RAZORPAY_WEBHOOK_SECRET,
 * supplied in header `x-razorpay-signature`.
 */
export class RazorpayPaymentWebhookAdapter implements PaymentWebhookAdapter {
  readonly provider = PaymentProvider.RAZORPAY;
  readonly wireProviderId = 'razorpay';

  constructor(private readonly configService: ConfigService) {}

  verifySignature(rawBody: Buffer, headers: IncomingHttpHeaders): void {
    const appCfg = this.configService.get<AppConfig>('app');
    const secret = appCfg?.razorpay?.webhookSecret;
    if (!secret) {
      throw new AppException(
        'Webhook could not be accepted at this time',
        HttpStatus.SERVICE_UNAVAILABLE,
        'WEBHOOK_TEMPORARILY_UNAVAILABLE',
      );
    }

    const rawSignature = this.readHeader(headers, 'x-razorpay-signature');
    if (!rawSignature || !/^[0-9a-f]{64}$/i.test(rawSignature)) {
      throw new AppException(
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_INVALID',
      );
    }

    const provided = Buffer.from(rawSignature.toLowerCase(), 'hex');
    const expected = createHmac('sha256', secret).update(rawBody).digest();

    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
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

    const eventType = typeof parsed.event === 'string' ? parsed.event.trim() : '';
    if (!eventType) {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    const payload = (parsed.payload ?? {}) as Record<string, unknown>;
    const paymentEntity = ((payload.payment as Record<string, unknown> | undefined)?.entity ??
      null) as Record<string, unknown> | null;
    const orderEntity = ((payload.order as Record<string, unknown> | undefined)?.entity ??
      null) as Record<string, unknown> | null;

    const providerEventId =
      this.readHeader(headers, 'x-razorpay-event-id') ??
      createHash('sha256').update(rawBody).digest('hex');

    const createdAt =
      typeof parsed.created_at === 'number'
        ? new Date(parsed.created_at * 1000).toISOString()
        : new Date().toISOString();
    const appCfg = this.configService.get<AppConfig>('app');
    if (typeof parsed.created_at === 'number') {
      const toleranceSeconds =
        appCfg?.paymentWebhookReplayToleranceSeconds ??
        appCfg?.paymentMockWebhookToleranceSeconds ??
        300;
      if (Math.abs(Date.now() / 1000 - parsed.created_at) > toleranceSeconds) {
        throw new AppException(
          'Webhook replay window has expired',
          HttpStatus.UNAUTHORIZED,
          'WEBHOOK_REPLAY_INVALID',
        );
      }
    }

    const normalizedOutcome = EVENT_TYPE_TO_OUTCOME[eventType];
    const providerOrderId =
      (typeof paymentEntity?.order_id === 'string' ? paymentEntity.order_id : undefined) ??
      (typeof orderEntity?.id === 'string' ? orderEntity.id : undefined);
    const providerPaymentId =
      typeof paymentEntity?.id === 'string' ? paymentEntity.id : undefined;
    const amountPaise =
      typeof paymentEntity?.amount === 'number'
        ? paymentEntity.amount
        : typeof orderEntity?.amount === 'number'
          ? orderEntity.amount
          : undefined;
    const currency =
      typeof paymentEntity?.currency === 'string'
        ? paymentEntity.currency
        : typeof orderEntity?.currency === 'string'
          ? orderEntity.currency
          : undefined;

    return {
      provider: PaymentProvider.RAZORPAY,
      wireProviderId: this.wireProviderId,
      providerEventId,
      eventType,
      occurredAt: createdAt,
      supported: Boolean(normalizedOutcome),
      ...(normalizedOutcome
        ? { normalizedOutcome }
        : { unsupportedReason: `Unsupported Razorpay event: ${eventType}` }),
      providerOrderId,
      providerPaymentId,
      amountPaise,
      currency,
      sanitizedEventData: {
        eventType,
        hasPaymentEntity: Boolean(paymentEntity),
        hasOrderEntity: Boolean(orderEntity),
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
