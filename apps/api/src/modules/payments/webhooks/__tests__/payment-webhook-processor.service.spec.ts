import type { ConfigService } from '@nestjs/config';
import { createHmac } from 'node:crypto';
import {
  PaymentAttemptStatus,
  PaymentProvider,
  PaymentStatus,
  PaymentStatusChangeSource,
  PaymentWebhookEventStatus,
} from '../../../../generated/prisma/client';
import type { StructuredLoggerService } from '../../../../shared/logger/structured-logger.service';
import type { PaymentLifecycleService } from '../../payment-lifecycle.service';
import type { PaymentRepository } from '../../payment.repository';
import { MockPaymentWebhookAdapter } from '../mock-payment-webhook.adapter';
import { PaymentWebhookProcessorService } from '../payment-webhook-processor.service';
import type { PaymentWebhookQueueService } from '../payment-webhook.queue';
import { PaymentWebhookRegistry } from '../payment-webhook.registry';
import type { PaymentWebhookRepository } from '../payment-webhook.repository';

const TEST_SECRET = 'unit-test-mock-webhook-secret-32-chars-min';

function makeSignedRequest(payloadObj: Record<string, unknown>) {
  const rawBody = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', TEST_SECRET)
    .update(`${ts}.${rawBody.toString('utf8')}`, 'utf8')
    .digest('hex');
  return {
    rawBody,
    headers: {
      'content-type': 'application/json',
      'x-mock-webhook-timestamp': String(ts),
      'x-mock-webhook-signature': `sha256=${sig}`,
    },
  };
}

describe('PaymentWebhookProcessorService (unit)', () => {
  const configService = {
    get: jest.fn((key: string) =>
      key === 'app'
        ? {
            environment: 'test',
            paymentProvider: PaymentProvider.MOCK,
            paymentMockWebhookSecret: TEST_SECRET,
            paymentMockWebhookToleranceSeconds: 300,
          }
        : undefined,
    ),
  } as unknown as ConfigService;

  const logger = {
    logStructured: jest.fn(),
  } as unknown as StructuredLoggerService;

  const registry = new PaymentWebhookRegistry(configService, [
    new MockPaymentWebhookAdapter(configService),
  ]);

  it('persists verified webhook, survives queue unavailability, and handles P2002 duplicates safely', async () => {
    const storedEvent = {
      id: 'evt-uuid-1',
      provider: PaymentProvider.MOCK,
      providerEventId: 'evt_mock_intake_1',
      eventType: 'payment.succeeded',
      processingStatus: PaymentWebhookEventStatus.RECEIVED,
    };

    const webhookRepo = {
      createVerifiedEvent: jest
        .fn()
        .mockResolvedValueOnce(storedEvent)
        .mockRejectedValueOnce({ code: 'P2002' }),
      findByProviderEventId: jest.fn().mockResolvedValue({
        ...storedEvent,
        processingStatus: PaymentWebhookEventStatus.PROCESSED,
      }),
    } as unknown as PaymentWebhookRepository;

    const queueService = {
      enqueueEvent: jest.fn().mockResolvedValue(false),
    } as unknown as PaymentWebhookQueueService;

    const processor = new PaymentWebhookProcessorService(
      registry,
      webhookRepo,
      {} as PaymentRepository,
      {} as PaymentLifecycleService,
      queueService,
      configService,
      logger,
    );

    const { rawBody, headers } = makeSignedRequest({
      id: 'evt_mock_intake_1',
      type: 'payment.succeeded',
      createdAt: '2026-12-16T10:30:00.000Z',
      data: {
        providerOrderId: 'mock_ord_1',
        providerPaymentId: 'mock_txn_1',
        amountPaise: 50000,
        currency: 'INR',
        status: 'SUCCESS',
      },
    });

    // Queue unavailable still returns 202 after durable PostgreSQL persistence
    const ack = await processor.handleIncomingWebhook('mock', rawBody, headers, 'req-1');
    expect(ack.httpStatus).toBe(202);
    expect(ack.body).toEqual({
      received: true,
      duplicate: false,
      eventId: 'evt-uuid-1',
      status: PaymentWebhookEventStatus.RECEIVED,
    });

    // Duplicate delivery returns 200 with actual persisted status
    const dupAck = await processor.handleIncomingWebhook('mock', rawBody, headers, 'req-2');
    expect(dupAck.httpStatus).toBe(200);
    expect(dupAck.body).toEqual({
      received: true,
      duplicate: true,
      eventId: 'evt-uuid-1',
      status: PaymentWebhookEventStatus.PROCESSED,
    });
  });

  it('rejects amount mismatch, currency mismatch, ref mismatch, unknown payment, and out-of-order events safely', async () => {
    const baseEvent = {
      id: 'evt-rec-1',
      provider: PaymentProvider.MOCK,
      providerEventId: 'evt_mock_rec_1',
      eventType: 'payment.succeeded',
      processingStatus: PaymentWebhookEventStatus.PROCESSING,
      retryCount: 0,
      maxRetries: 5,
      verifiedAt: new Date(),
      sanitizedEventData: {
        providerOrderId: 'mock_ord_1',
        providerPaymentId: 'mock_txn_1',
        amountPaise: 50000,
        currency: 'INR',
        normalizedStatus: 'SUCCESS',
      },
    };

    const runFailureCase = async (
      attemptRow: Record<string, unknown> | null,
      paymentRow: Record<string, unknown> | null,
      eventOverride: Record<string, unknown> = {},
    ) => {
      const eventObj = { ...baseEvent, ...eventOverride };
      const markEventFailed = jest.fn().mockResolvedValue({});
      const webhookRepo = {
        claimEventForProcessing: jest.fn().mockResolvedValue({ count: 1 }),
        findById: jest.fn().mockResolvedValue(eventObj),
        findAttemptForReconciliation: jest.fn().mockResolvedValue(attemptRow),
        markEventFailed,
      } as unknown as PaymentWebhookRepository;

      const paymentRepo = {
        runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb({})),
        lockPaymentRowForUpdate: jest.fn(),
        findPaymentWithDetailsById: jest.fn().mockResolvedValue(paymentRow),
      } as unknown as PaymentRepository;

      const transitionStatus = jest.fn();
      const processor = new PaymentWebhookProcessorService(
        registry,
        webhookRepo,
        paymentRepo,
        { transitionStatus } as unknown as PaymentLifecycleService,
        { enqueueEvent: jest.fn() } as unknown as PaymentWebhookQueueService,
        configService,
        logger,
      );

      const outcome = await processor.processEventById('evt-rec-1');
      expect(outcome.status).toBe(PaymentWebhookEventStatus.FAILED);
      expect(transitionStatus).not.toHaveBeenCalled();
      return markEventFailed.mock.calls[0][1] as {
        errorCode: string;
        nextRetryAt: Date | null;
      };
    };

    const baseAttempt = {
      id: 'att-1',
      paymentId: 'pay-1',
      provider: PaymentProvider.MOCK,
      providerOrderRef: 'mock_ord_1',
      providerPaymentRef: 'mock_txn_1',
      attemptStatus: PaymentAttemptStatus.PENDING,
      payment: { id: 'pay-1', provider: PaymentProvider.MOCK },
    };
    const basePayment = {
      id: 'pay-1',
      paymentReference: 'PAY-1',
      orderId: 'order-1',
      provider: PaymentProvider.MOCK,
      status: PaymentStatus.PENDING,
      currency: 'INR',
      expectedAmountPaise: 50000,
      gatewayPaymentRef: null,
      capturedAmountPaise: 0,
    };

    expect((await runFailureCase(null, null)).errorCode).toBe('WEBHOOK_UNKNOWN_PAYMENT');

    expect(
      (await runFailureCase({ ...baseAttempt, providerPaymentRef: 'different_txn' }, basePayment))
        .errorCode,
    ).toBe('WEBHOOK_PROVIDER_REF_MISMATCH');

    expect(
      (await runFailureCase(baseAttempt, { ...basePayment, expectedAmountPaise: 99000 })).errorCode,
    ).toBe('WEBHOOK_AMOUNT_MISMATCH');

    expect((await runFailureCase(baseAttempt, { ...basePayment, currency: 'USD' })).errorCode).toBe(
      'WEBHOOK_CURRENCY_MISMATCH',
    );

    // Out-of-order pending webhook arriving after payment was CAPTURED
    expect(
      (
        await runFailureCase(
          baseAttempt,
          { ...basePayment, status: PaymentStatus.CAPTURED },
          {
            eventType: 'payment.pending',
            sanitizedEventData: {
              ...baseEvent.sanitizedEventData,
              normalizedStatus: 'PENDING',
            },
          },
        )
      ).errorCode,
    ).toBe('INVALID_PAYMENT_TRANSITION');
  });

  it('schedules bounded retries on transient failure and recovers due events when queue is unavailable', async () => {
    const dueEvent = {
      id: 'evt-due-1',
      provider: PaymentProvider.MOCK,
      providerEventId: 'evt_mock_due_1',
      eventType: 'payment.succeeded',
      processingStatus: PaymentWebhookEventStatus.RECEIVED,
      retryCount: 0,
      maxRetries: 5,
      verifiedAt: new Date(),
      sanitizedEventData: {
        providerOrderId: 'mock_ord_1',
        providerPaymentId: 'mock_txn_1',
        amountPaise: 50000,
        currency: 'INR',
        normalizedStatus: 'SUCCESS',
      },
    };

    const markEventFailed = jest.fn().mockResolvedValue({});
    const markEventProcessed = jest.fn().mockResolvedValue({});
    const webhookRepo = {
      findDueEventsForRecovery: jest.fn().mockResolvedValue([dueEvent]),
      claimEventForProcessing: jest.fn().mockResolvedValue({ count: 1 }),
      findById: jest.fn().mockResolvedValue(dueEvent),
      findAttemptForReconciliation: jest
        .fn()
        .mockRejectedValueOnce(new Error('ETIMEDOUT transient db glitch'))
        .mockResolvedValueOnce({
          id: 'att-1',
          paymentId: 'pay-1',
          provider: PaymentProvider.MOCK,
          providerOrderRef: 'mock_ord_1',
          providerPaymentRef: 'mock_txn_1',
          attemptStatus: PaymentAttemptStatus.PENDING,
          payment: { id: 'pay-1', provider: PaymentProvider.MOCK },
        }),
      markEventFailed,
      markEventProcessed,
    } as unknown as PaymentWebhookRepository;

    const paymentRepo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb({})),
      lockPaymentRowForUpdate: jest.fn(),
      findPaymentWithDetailsById: jest.fn().mockResolvedValue({
        id: 'pay-1',
        paymentReference: 'PAY-1',
        orderId: 'order-1',
        provider: PaymentProvider.MOCK,
        status: PaymentStatus.PENDING,
        currency: 'INR',
        expectedAmountPaise: 50000,
        gatewayPaymentRef: null,
        capturedAmountPaise: 0,
      }),
      updateAttempt: jest.fn().mockResolvedValue({ count: 1 }),
      confirmOrderFromVerifiedPayment: jest.fn().mockResolvedValue(true),
    } as unknown as PaymentRepository;

    const transitionStatus = jest.fn().mockResolvedValue({});
    const queueService = {
      enqueueEvent: jest.fn().mockResolvedValue(false),
    } as unknown as PaymentWebhookQueueService;

    const processor = new PaymentWebhookProcessorService(
      registry,
      webhookRepo,
      paymentRepo,
      { transitionStatus } as unknown as PaymentLifecycleService,
      queueService,
      configService,
      logger,
    );

    // First attempt hits transient DB error -> retry scheduled with nextRetryAt
    const first = await processor.recoverDueEvents(25, true);
    expect(first).toEqual({ scanned: 1, queued: 0, processedInline: 1 });
    expect(markEventFailed).toHaveBeenCalledWith(
      'evt-due-1',
      expect.objectContaining({
        retryCount: 1,
        errorCode: 'WEBHOOK_PROCESSING_ERROR',
        nextRetryAt: expect.any(Date),
      }),
    );

    // Second recovery pass succeeds inline
    const second = await processor.recoverDueEvents(25, true);
    expect(second).toEqual({ scanned: 1, queued: 0, processedInline: 1 });
    expect(transitionStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: 'pay-1',
        toStatus: PaymentStatus.CAPTURED,
        changeSource: PaymentStatusChangeSource.WEBHOOK,
      }),
      expect.anything(),
    );
    expect(markEventProcessed).toHaveBeenCalledWith(
      'evt-due-1',
      'pay-1',
      'att-1',
      expect.anything(),
    );
  });
});
