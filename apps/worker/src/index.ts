import { pathToFileURL } from 'node:url';
import { bootstrapPaymentWebhookWorkerRuntime } from '@kisan/api/worker-runtime';
import { BRAND_IDENTITY } from '@kisan/contracts';
import { CreditNoteBullWorker } from './credit-note.worker.js';
import { InvoiceBullWorker } from './invoice.worker.js';
import { NotificationBullWorker } from './notification.worker.js';
import { PaymentRefundBullWorker } from './payment-refund.worker.js';
import { PaymentWebhookBullWorker } from './payment-webhook.worker.js';
import { PromotionBullWorker } from './promotion.worker.js';

export function getWorkerMetadata() {
  return {
    service: 'kisan-worker',
    brand: BRAND_IDENTITY.companyName,
    sellerModel: BRAND_IDENTITY.sellerModel,
  };
}

export { CreditNoteBullWorker } from './credit-note.worker.js';
export { InvoiceBullWorker } from './invoice.worker.js';
export { NotificationBullWorker } from './notification.worker.js';
export { PaymentRefundBullWorker } from './payment-refund.worker.js';
export { PaymentWebhookBullWorker } from './payment-webhook.worker.js';
export { PromotionBullWorker } from './promotion.worker.js';

export async function startWorkerDaemon(): Promise<{
  worker: PaymentWebhookBullWorker;
  refundWorker: PaymentRefundBullWorker;
  invoiceWorker: InvoiceBullWorker;
  creditNoteWorker: CreditNoteBullWorker;
  notificationWorker: NotificationBullWorker;
  promotionWorker: PromotionBullWorker;
  shutdown: () => Promise<void>;
}> {
  const runtime = await bootstrapPaymentWebhookWorkerRuntime();
  const redisUrl = runtime.redisUrl ?? process.env.REDIS_URL;

  const worker = new PaymentWebhookBullWorker({
    redisUrl,
    handlers: {
      processEvent: runtime.processEvent,
      recoverDueEvents: runtime.recoverDueEvents,
    },
  });

  const refundWorker = new PaymentRefundBullWorker({
    redisUrl,
    handlers: {
      processRefund: runtime.processRefund,
      recoverDueRefunds: runtime.recoverDueRefunds,
    },
  });

  const invoiceWorker = new InvoiceBullWorker({
    redisUrl,
    handlers: {
      issueInvoiceForOrder: runtime.issueInvoiceForOrder,
      generateInvoicePdf: runtime.generateInvoicePdf,
      recoverDueDocuments: runtime.recoverDueInvoiceDocuments,
    },
  });

  const creditNoteWorker = new CreditNoteBullWorker({
    redisUrl,
    handlers: {
      issueCreditNote: runtime.issueCreditNote,
      generateCreditNotePdf: runtime.generateCreditNotePdf,
      evaluateRefundEligibility: runtime.evaluateRefundCreditNoteEligibility,
      recoverDueDocuments: runtime.recoverDueCreditNoteDocuments,
    },
  });

  const notificationWorker = new NotificationBullWorker({
    redisUrl,
    handlers: {
      processNotificationDelivery: runtime.processNotificationDelivery,
    },
  });

  const promotionWorker = new PromotionBullWorker({
    redisUrl,
    handlers: {
      expirePromotionReservations: runtime.expirePromotionReservations,
    },
  });

  await Promise.all([
    worker.start(),
    refundWorker.start(),
    invoiceWorker.start(),
    creditNoteWorker.start(),
    notificationWorker.start(),
    promotionWorker.start(),
  ]);
  await Promise.all([
    worker.runRecoveryTick(),
    refundWorker.runRecoveryTick(),
    invoiceWorker.runRecoveryTick(),
    creditNoteWorker.runRecoveryTick(),
    promotionWorker.runRecoveryTick(),
  ]);

  const shutdown = async () => {
    await Promise.all([
      worker.close(),
      refundWorker.close(),
      invoiceWorker.close(),
      creditNoteWorker.close(),
      notificationWorker.close(),
      promotionWorker.close(),
    ]);
    await runtime.close();
  };

  return {
    worker,
    refundWorker,
    invoiceWorker,
    creditNoteWorker,
    notificationWorker,
    promotionWorker,
    shutdown,
  };
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  startWorkerDaemon()
    .then(({ shutdown }) => {
      const handleSignal = () => {
        void shutdown().finally(() => process.exit(0));
      };
      process.once('SIGINT', handleSignal);
      process.once('SIGTERM', handleSignal);
    })
    .catch((err: unknown) => {
      console.error(
        'Worker failed to start:',
        err instanceof Error ? err.message : 'Unknown error',
      );
      process.exit(1);
    });
}
