import assert from 'node:assert/strict';
import test from 'node:test';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import {
  CREDIT_NOTE_EVALUATE_REFUND_JOB,
  CREDIT_NOTE_GENERATE_PDF_JOB,
  CREDIT_NOTE_ISSUE_JOB,
  CREDIT_NOTE_QUEUE_NAME,
  INVOICE_GENERATE_PDF_JOB,
  INVOICE_ISSUE_FOR_ORDER_JOB,
  INVOICE_QUEUE_NAME,
  NOTIFICATION_DISPATCH_JOB,
  NOTIFICATION_QUEUE_NAME,
  NOTIFICATION_RETRY_JOB,
} from '@kisan/contracts';
import { CreditNoteBullWorker, InvoiceBullWorker, NotificationBullWorker } from '../dist/index.js';

test('InvoiceBullWorker processes BullMQ invoice and PDF jobs from Redis and runs recovery ticks', async () => {
  const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  const issuedOrderIds = [];
  const pdfInvoiceIds = [];
  let recoveryCalls = 0;

  const worker = new InvoiceBullWorker({
    redisUrl,
    concurrency: 2,
    recoveryIntervalMs: 0,
    handlers: {
      issueInvoiceForOrder: async (orderId) => {
        issuedOrderIds.push(orderId);
        return { issued: true, invoiceId: `inv-${orderId}` };
      },
      generateInvoicePdf: async (invoiceId) => {
        pdfInvoiceIds.push(invoiceId);
        return { generated: true, status: 'GENERATED' };
      },
      recoverDueDocuments: async (_limit, inlineFallback) => {
        recoveryCalls += 1;
        assert.equal(inlineFallback, true);
        return { scanned: 1, queued: 0, processedInline: 1 };
      },
    },
  });

  await worker.start();

  const probeRedis = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
  const queue = new Queue(INVOICE_QUEUE_NAME, { connection: probeRedis });

  const orderId = `ord-inv-worker-${Date.now()}`;
  const invoiceId = `inv-pdf-worker-${Date.now()}`;

  await queue.add(
    INVOICE_ISSUE_FOR_ORDER_JOB,
    { orderId, correlationId: 'corr-inv-1', triggerSource: 'DISPATCHED' },
    { jobId: `test_issue_${orderId}` },
  );
  await queue.add(
    INVOICE_GENERATE_PDF_JOB,
    { invoiceId, correlationId: 'corr-inv-2' },
    { jobId: `test_pdf_${invoiceId}` },
  );

  const deadline = Date.now() + 5000;
  while (
    (!issuedOrderIds.includes(orderId) || !pdfInvoiceIds.includes(invoiceId)) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  assert.equal(issuedOrderIds.includes(orderId), true);
  assert.equal(pdfInvoiceIds.includes(invoiceId), true);

  const recovery = await worker.runRecoveryTick();
  assert.equal(recoveryCalls, 1);
  assert.equal(recovery.processedInline, 1);

  await queue.close();
  probeRedis.disconnect();
  await worker.close();
});

test('NotificationBullWorker processes BullMQ dispatch and retry jobs from Redis', async () => {
  const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  const processedIds = [];

  const worker = new NotificationBullWorker({
    redisUrl,
    concurrency: 2,
    handlers: {
      processNotificationDelivery: async (notificationId) => {
        processedIds.push(notificationId);
        return { processed: true, status: 'DELIVERED' };
      },
    },
  });

  await worker.start();

  const probeRedis = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
  const queue = new Queue(NOTIFICATION_QUEUE_NAME, { connection: probeRedis });

  const ts = Date.now();
  const notifDispatchId = `notif-dispatch-${ts}`;
  const notifRetryId = `notif-retry-${ts}`;

  await queue.add(
    NOTIFICATION_DISPATCH_JOB,
    { notificationId: notifDispatchId, correlationId: 'corr-notif-1' },
    { jobId: `test_notif_dispatch_${ts}` },
  );
  await queue.add(
    NOTIFICATION_RETRY_JOB,
    { notificationId: notifRetryId, requestedByUserId: 'admin-1', correlationId: 'corr-notif-2' },
    { jobId: `test_notif_retry_${ts}` },
  );

  const deadline = Date.now() + 5000;
  while (
    (!processedIds.includes(notifDispatchId) || !processedIds.includes(notifRetryId)) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  assert.equal(processedIds.includes(notifDispatchId), true);
  assert.equal(processedIds.includes(notifRetryId), true);

  await queue.close();
  probeRedis.disconnect();
  await worker.close();
});

test('CreditNoteBullWorker processes BullMQ issue, PDF, and eligibility jobs from Redis and runs recovery ticks', async () => {
  const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  const issuedCreditNoteIds = [];
  const pdfCreditNoteIds = [];
  const evaluatedRefundIds = [];
  let recoveryCalls = 0;

  const worker = new CreditNoteBullWorker({
    redisUrl,
    concurrency: 2,
    recoveryIntervalMs: 0,
    handlers: {
      issueCreditNote: async (creditNoteId) => {
        issuedCreditNoteIds.push(creditNoteId);
        return { issued: true, status: 'ISSUED' };
      },
      generateCreditNotePdf: async (creditNoteId) => {
        pdfCreditNoteIds.push(creditNoteId);
        return { generated: true, status: 'GENERATED' };
      },
      evaluateRefundEligibility: async (refundId) => {
        evaluatedRefundIds.push(refundId);
        return { eligible: true };
      },
      recoverDueDocuments: async (_limit, inlineFallback) => {
        recoveryCalls += 1;
        assert.equal(inlineFallback, true);
        return { scanned: 0, queued: 0, processedInline: 0 };
      },
    },
  });

  await worker.start();

  const probeRedis = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
  const queue = new Queue(CREDIT_NOTE_QUEUE_NAME, { connection: probeRedis });

  const ts = Date.now();
  const issueCnId = `cn-issue-${ts}`;
  const pdfCnId = `cn-pdf-${ts}`;
  const evalRefundId = `rfnd-eval-${ts}`;

  await queue.add(
    CREDIT_NOTE_ISSUE_JOB,
    { creditNoteId: issueCnId, correlationId: 'corr-cn-1' },
    { jobId: `test_cn_issue_${ts}` },
  );
  await queue.add(
    CREDIT_NOTE_GENERATE_PDF_JOB,
    { creditNoteId: pdfCnId, correlationId: 'corr-cn-2' },
    { jobId: `test_cn_pdf_${ts}` },
  );
  await queue.add(
    CREDIT_NOTE_EVALUATE_REFUND_JOB,
    { refundId: evalRefundId, correlationId: 'corr-cn-3' },
    { jobId: `test_cn_eval_${ts}` },
  );

  const deadline = Date.now() + 5000;
  while (
    (!issuedCreditNoteIds.includes(issueCnId) ||
      !pdfCreditNoteIds.includes(pdfCnId) ||
      !evaluatedRefundIds.includes(evalRefundId)) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  assert.equal(issuedCreditNoteIds.includes(issueCnId), true);
  assert.equal(pdfCreditNoteIds.includes(pdfCnId), true);
  assert.equal(evaluatedRefundIds.includes(evalRefundId), true);

  const recovery = await worker.runRecoveryTick();
  assert.equal(recoveryCalls, 1);
  assert.equal(recovery.scanned, 0);

  await queue.close();
  probeRedis.disconnect();
  await worker.close();
});

test('NotificationBullWorker processes BullMQ dispatch and retry jobs from Redis', async () => {
  const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
  const processedIds = [];

  const worker = new NotificationBullWorker({
    redisUrl,
    concurrency: 2,
    handlers: {
      processNotificationDelivery: async (notificationId) => {
        processedIds.push(notificationId);
        return { processed: true, status: 'DELIVERED' };
      },
    },
  });

  await worker.start();

  const probeRedis = new Redis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: false });
  const queue = new Queue(NOTIFICATION_QUEUE_NAME, { connection: probeRedis });

  const ts = Date.now();
  const notifDispatchId = `notif-dispatch-${ts}`;
  const notifRetryId = `notif-retry-${ts}`;

  await queue.add(
    NOTIFICATION_DISPATCH_JOB,
    { notificationId: notifDispatchId, correlationId: 'corr-notif-1' },
    { jobId: `test_notif_dispatch_${ts}` },
  );
  await queue.add(
    NOTIFICATION_RETRY_JOB,
    { notificationId: notifRetryId, requestedByUserId: 'admin-1', correlationId: 'corr-notif-2' },
    { jobId: `test_notif_retry_${ts}` },
  );

  const deadline = Date.now() + 5000;
  while (
    (!processedIds.includes(notifDispatchId) || !processedIds.includes(notifRetryId)) &&
    Date.now() < deadline
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  assert.equal(processedIds.includes(notifDispatchId), true);
  assert.equal(processedIds.includes(notifRetryId), true);

  await queue.close();
  probeRedis.disconnect();
  await worker.close();
});
