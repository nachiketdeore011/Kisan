import type { IncomingHttpHeaders } from 'node:http';
import type { PaymentProvider } from '../../../generated/prisma/client';

export type NormalizedWebhookOutcome = 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED';

export interface NormalizedWebhookEvent {
  provider: PaymentProvider;
  wireProviderId: string;
  providerEventId: string;
  eventType: string;
  occurredAt: string;
  supported: boolean;
  unsupportedReason?: string;
  normalizedOutcome?: NormalizedWebhookOutcome;
  providerOrderId?: string;
  providerPaymentId?: string;
  amountPaise?: number;
  currency?: string;
  sanitizedEventData: Record<string, unknown>;
}

export interface PaymentWebhookAdapter {
  readonly provider: PaymentProvider;
  readonly wireProviderId: string;

  verifySignature(rawBody: Buffer, headers: IncomingHttpHeaders): void;
  parseAndNormalize(rawBody: Buffer, headers: IncomingHttpHeaders): NormalizedWebhookEvent;
}

export const PAYMENT_WEBHOOK_ADAPTERS = Symbol('PAYMENT_WEBHOOK_ADAPTERS');
