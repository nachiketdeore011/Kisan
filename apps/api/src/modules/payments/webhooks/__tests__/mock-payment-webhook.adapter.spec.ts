import type { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import { PaymentProvider } from '../../../../generated/prisma/client';
import { MockPaymentWebhookAdapter } from '../mock-payment-webhook.adapter';
import { PaymentWebhookRegistry } from '../payment-webhook.registry';

const TEST_WEBHOOK_SECRET = 'mock-webhook-secret-at-least-32-chars-long';

function createConfigService(overrides: Record<string, unknown> = {}): ConfigService {
  return {
    get: jest.fn((key: string) => {
      if (key === 'app') {
        return {
          environment: 'test',
          paymentProvider: PaymentProvider.MOCK,
          paymentMockWebhookSecret: TEST_WEBHOOK_SECRET,
          paymentMockWebhookToleranceSeconds: 300,
          ...overrides,
        };
      }
      return undefined;
    }),
  } as unknown as ConfigService;
}

function signPayload(rawBody: string, timestampSeconds: number, secret = TEST_WEBHOOK_SECRET) {
  const digest = createHmac('sha256', secret)
    .update(`${timestampSeconds}.${rawBody}`, 'utf8')
    .digest('hex');
  return {
    'content-type': 'application/json',
    'x-mock-webhook-timestamp': String(timestampSeconds),
    'x-mock-webhook-signature': `sha256=${digest}`,
  };
}

describe('MockPaymentWebhookAdapter & PaymentWebhookRegistry (unit)', () => {
  it('verifies valid HMAC-SHA256 mock signature and parses supported events', () => {
    const adapter = new MockPaymentWebhookAdapter(createConfigService());
    const nowSec = Math.floor(Date.now() / 1000);
    const raw = JSON.stringify({
      id: 'evt_mock_001',
      type: 'payment.succeeded',
      createdAt: '2026-12-16T10:30:00.000Z',
      data: {
        providerOrderId: 'mock_ord_1',
        providerPaymentId: 'mock_txn_1',
        amountPaise: 120000,
        currency: 'INR',
        status: 'SUCCESS',
      },
    });
    const headers = signPayload(raw, nowSec);

    expect(() => adapter.verifySignature(Buffer.from(raw, 'utf8'), headers)).not.toThrow();

    const parsed = adapter.parseAndNormalize(Buffer.from(raw, 'utf8'), headers);
    expect(parsed.supported).toBe(true);
    expect(parsed.providerEventId).toBe('evt_mock_001');
    expect(parsed.normalizedOutcome).toBe('SUCCESS');
    expect(parsed.amountPaise).toBe(120000);
    expect(parsed.currency).toBe('INR');
  });

  it('rejects missing, invalid, and expired mock webhook signatures', () => {
    const adapter = new MockPaymentWebhookAdapter(createConfigService());
    const nowSec = Math.floor(Date.now() / 1000);
    const raw = '{"id":"evt_1","type":"payment.pending"}';

    expect(() => adapter.verifySignature(Buffer.from(raw, 'utf8'), {})).toThrow(
      /signature verification failed/i,
    );

    const badSigHeaders = {
      'x-mock-webhook-timestamp': String(nowSec),
      'x-mock-webhook-signature': `sha256=${'a'.repeat(64)}`,
    };
    expect(() => adapter.verifySignature(Buffer.from(raw, 'utf8'), badSigHeaders)).toThrow(
      /signature verification failed/i,
    );

    const staleHeaders = signPayload(raw, nowSec - 600);
    expect(() => adapter.verifySignature(Buffer.from(raw, 'utf8'), staleHeaders)).toThrow(
      /signature verification failed/i,
    );
  });

  it('rejects malformed payloads and safely flags unsupported verified events', () => {
    const adapter = new MockPaymentWebhookAdapter(createConfigService());

    expect(() => adapter.parseAndNormalize(Buffer.from('{invalid', 'utf8'), {})).toThrow(
      /payload is invalid/i,
    );

    const mismatchedStatus = JSON.stringify({
      id: 'evt_mock_bad_status',
      type: 'payment.succeeded',
      createdAt: '2026-12-16T10:30:00.000Z',
      data: {
        providerOrderId: 'mock_ord_1',
        providerPaymentId: 'mock_txn_1',
        amountPaise: 120000,
        currency: 'INR',
        status: 'FAILED',
      },
    });
    expect(() => adapter.parseAndNormalize(Buffer.from(mismatchedStatus, 'utf8'), {})).toThrow(
      /payload is invalid/i,
    );

    const unsupported = JSON.stringify({
      id: 'evt_mock_unsupported',
      type: 'settlement.completed',
      createdAt: '2026-12-16T10:30:00.000Z',
      data: { settlementId: 'stl_1' },
    });
    const parsedUnsupported = adapter.parseAndNormalize(Buffer.from(unsupported, 'utf8'), {});
    expect(parsedUnsupported.supported).toBe(false);
    expect(parsedUnsupported.providerEventId).toBe('evt_mock_unsupported');
  });

  it('prohibits mock webhook adapter in production and when non-MOCK provider is active', () => {
    expect(
      () => new MockPaymentWebhookAdapter(createConfigService({ environment: 'production' })),
    ).toThrow(/cannot be instantiated in production/);

    const prodConfig = createConfigService({
      environment: 'production',
      paymentProvider: PaymentProvider.RAZORPAY,
    });
    const devAdapter = new MockPaymentWebhookAdapter(createConfigService());
    expect(() => new PaymentWebhookRegistry(prodConfig, [devAdapter])).toThrow(
      /cannot be registered in production/,
    );

    const razorpayConfig = createConfigService({
      environment: 'test',
      paymentProvider: PaymentProvider.RAZORPAY,
    });
    const registryMismatch = new PaymentWebhookRegistry(razorpayConfig, [devAdapter]);
    expect(() => registryMismatch.getEnabledAdapter('mock')).toThrow(/provider not found/i);
  });
});
