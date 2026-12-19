import assert from 'node:assert/strict';
import test from 'node:test';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  PAYMENT_REFUND_JOB_NAME,
  PAYMENT_REFUND_QUEUE_NAME,
  PAYMENT_WEBHOOK_JOB_NAME,
  PAYMENT_WEBHOOK_QUEUE_NAME,
} from '@kisan/contracts';
import {
  PaymentRefundBullWorker,
  PaymentWebhookBullWorker,
  getWorkerMetadata,
} from '../dist/index.js';

test('getWorkerMetadata reports single-seller kisan worker identity', () => {
  const meta = getWorkerMetadata();
  assert.equal(meta.service, 'kisan-worker');
  assert.equal(meta.sellerModel, 'single-company-direct');
});

test('PaymentWebhookBullWorker processes BullMQ jobs from Redis and runs durable recovery ticks', async () => {
  const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  const processedEventIds = [];
  let recoveryCalls = 0;

  const worker = new PaymentWebhookBullWorker({
    redisUrl,
    concurrency: 2,
    recoveryIntervalMs: 0,
    handlers: {
      processEvent: async (eventId) => {
        processedEventIds.push(eventId);
        return { claimed: true, status: 'PROCESSED' };
      },
      recoverDueEvents: async (_limit, inlineFallback) => {
        recoveryCalls += 1;
        assert.equal(inlineFallback, true);
        return { scanned: 0, queued: 0, processedInline: 0 };
      },
    },
  });

  await worker.start();

  const probeRedis = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
  const queue = new Queue(PAYMENT_WEBHOOK_QUEUE_NAME, { connection: probeRedis });

  const testEventId = `evt-worker-test-${Date.now()}`;
  await queue.add(
    PAYMENT_WEBHOOK_JOB_NAME,
    { eventId: testEventId, correlationId: 'corr-worker-1' },
    { jobId: `test_${testEventId}` },
  );

  // Poll briefly until BullMQ worker consumes the queued job
  const deadline = Date.now() + 5000;
  while (!processedEventIds.includes(testEventId) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  assert.equal(processedEventIds.includes(testEventId), true);

  const recovery = await worker.runRecoveryTick();
  assert.equal(recoveryCalls, 1);
  assert.equal(recovery.scanned, 0);

  await queue.close();
  probeRedis.disconnect();
  await worker.close();
});

test('PaymentRefundBullWorker processes BullMQ refund jobs from Redis and runs durable recovery ticks', async () => {
  const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  const processedRefundIds = [];
  let recoveryCalls = 0;

  const refundWorker = new PaymentRefundBullWorker({
    redisUrl,
    concurrency: 2,
    recoveryIntervalMs: 0,
    handlers: {
      processRefund: async (refundId) => {
        processedRefundIds.push(refundId);
        return { claimed: true, status: 'PROCESSED' };
      },
      recoverDueRefunds: async () => {
        recoveryCalls += 1;
        return { scanned: 0, queued: 0, processedInline: 0 };
      },
    },
  });

  await refundWorker.start();

  const probeRedis = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
  const queue = new Queue(PAYMENT_REFUND_QUEUE_NAME, { connection: probeRedis });

  const testRefundId = `rfnd-worker-test-${Date.now()}`;
  await queue.add(
    PAYMENT_REFUND_JOB_NAME,
    { refundId: testRefundId, correlationId: 'corr-rfnd-1' },
    { jobId: `test_${testRefundId}` },
  );

  const deadline = Date.now() + 5000;
  while (!processedRefundIds.includes(testRefundId) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  assert.equal(processedRefundIds.includes(testRefundId), true);
  await refundWorker.runRecoveryTick();
  assert.equal(recoveryCalls, 1);

  await queue.close();
  probeRedis.disconnect();
  await refundWorker.close();
});
