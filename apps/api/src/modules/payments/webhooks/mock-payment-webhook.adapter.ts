import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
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
  'payment.pending': 'PENDING',
  'payment.succeeded': 'SUCCESS',
  'payment.failed': 'FAILED',
  'payment.expired': 'EXPIRED',
};

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const UNIX_SECONDS_PATTERN = /^\d{1,12}$/;
const SIGNATURE_HEADER_PATTERN = /^sha256=([0-9a-f]{64})$/i;
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

export class MockPaymentWebhookAdapter implements PaymentWebhookAdapter {
  readonly provider = PaymentProvider.MOCK;
  readonly wireProviderId = 'mock';

  constructor(private readonly configService: ConfigService) {
    const appCfg = this.configService.get<AppConfig>('app');
    if (appCfg?.environment === 'production') {
      throw new Error('MockPaymentWebhookAdapter cannot be instantiated in production.');
    }
  }

  verifySignature(rawBody: Buffer, headers: IncomingHttpHeaders): void {
    const appCfg = this.configService.get<AppConfig>('app');
    if (!appCfg || appCfg.environment === 'production') {
      throw new AppException(
        'Webhook provider not found',
        HttpStatus.NOT_FOUND,
        'WEBHOOK_PROVIDER_NOT_FOUND',
      );
    }

    const secret = appCfg.paymentMockWebhookSecret;
    if (!secret) {
      throw new AppException(
        'Webhook could not be accepted at this time',
        HttpStatus.SERVICE_UNAVAILABLE,
        'WEBHOOK_TEMPORARILY_UNAVAILABLE',
      );
    }

    const rawTimestamp = this.readHeader(headers, 'x-mock-webhook-timestamp');
    const rawSignature = this.readHeader(headers, 'x-mock-webhook-signature');

    if (!rawTimestamp || !UNIX_SECONDS_PATTERN.test(rawTimestamp)) {
      throw new AppException(
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_INVALID',
      );
    }

    const timestampSeconds = Number(rawTimestamp);
    const nowSeconds = Math.floor(Date.now() / 1000);
    const tolerance = appCfg.paymentMockWebhookToleranceSeconds ?? 300;
    if (
      !Number.isSafeInteger(timestampSeconds) ||
      Math.abs(nowSeconds - timestampSeconds) > tolerance
    ) {
      throw new AppException(
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_INVALID',
      );
    }

    const sigMatch = rawSignature ? SIGNATURE_HEADER_PATTERN.exec(rawSignature) : null;
    if (!sigMatch?.[1]) {
      throw new AppException(
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_INVALID',
      );
    }

    const providedDigest = Buffer.from(sigMatch[1].toLowerCase(), 'hex');
    const signedPayload = `${rawTimestamp}.${rawBody.toString('utf8')}`;
    const expectedDigest = createHmac('sha256', secret).update(signedPayload, 'utf8').digest();

    if (
      providedDigest.length !== expectedDigest.length ||
      !timingSafeEqual(providedDigest, expectedDigest)
    ) {
      throw new AppException(
        'Webhook signature verification failed',
        HttpStatus.UNAUTHORIZED,
        'WEBHOOK_SIGNATURE_INVALID',
      );
    }
  }

  parseAndNormalize(rawBody: Buffer, _headers: IncomingHttpHeaders): NormalizedWebhookEvent {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    const body = parsed as Record<string, unknown>;
    const providerEventId = typeof body.id === 'string' ? body.id.trim() : '';
    const eventType = typeof body.type === 'string' ? body.type.trim() : '';
    const createdAt = typeof body.createdAt === 'string' ? body.createdAt.trim() : '';

    if (
      !providerEventId ||
      providerEventId.length > 128 ||
      !eventType ||
      eventType.length > 80 ||
      !ISO_TIMESTAMP_PATTERN.test(createdAt) ||
      Number.isNaN(Date.parse(createdAt))
    ) {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    const expectedOutcome = EVENT_TYPE_TO_OUTCOME[eventType];
    if (!expectedOutcome) {
      return {
        provider: this.provider,
        wireProviderId: this.wireProviderId,
        providerEventId,
        eventType,
        occurredAt: createdAt,
        supported: false,
        unsupportedReason: `Unsupported webhook event type: ${eventType}`,
        sanitizedEventData: {
          eventType,
          occurredAt: createdAt,
          unsupported: true,
        },
      };
    }

    const data = body.data as Record<string, unknown>;
    const providerOrderId =
      typeof data.providerOrderId === 'string' ? data.providerOrderId.trim() : '';
    const providerPaymentId =
      typeof data.providerPaymentId === 'string' ? data.providerPaymentId.trim() : '';
    const currency = typeof data.currency === 'string' ? data.currency.trim().toUpperCase() : '';
    const status = typeof data.status === 'string' ? data.status.trim().toUpperCase() : '';
    const amountPaise = data.amountPaise;

    if (
      !providerOrderId ||
      providerOrderId.length > 128 ||
      !providerPaymentId ||
      providerPaymentId.length > 128 ||
      typeof amountPaise !== 'number' ||
      !Number.isSafeInteger(amountPaise) ||
      amountPaise <= 0 ||
      !CURRENCY_CODE_PATTERN.test(currency) ||
      status !== expectedOutcome
    ) {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    return {
      provider: this.provider,
      wireProviderId: this.wireProviderId,
      providerEventId,
      eventType,
      occurredAt: createdAt,
      supported: true,
      normalizedOutcome: expectedOutcome,
      providerOrderId,
      providerPaymentId,
      amountPaise,
      currency,
      sanitizedEventData: {
        providerOrderId,
        providerPaymentId,
        amountPaise,
        currency,
        normalizedStatus: expectedOutcome,
        occurredAt: createdAt,
      },
    };
  }

  private readHeader(headers: IncomingHttpHeaders, key: string): string | undefined {
    const value = headers[key];
    if (Array.isArray(value)) {
      return value[0]?.trim();
    }
    return value?.trim();
  }
}
