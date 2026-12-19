import {
  type GenerateInvoicePdfJobData,
  INVOICE_GENERATE_PDF_JOB,
  INVOICE_ISSUE_FOR_ORDER_JOB,
  INVOICE_QUEUE_NAME,
  type IssueInvoiceForOrderJobData,
} from '@kisan/contracts';
import { type Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';

export interface InvoiceWorkerProcessorHandlers {
  issueInvoiceForOrder: (
    orderId: string,
    correlationId?: string,
    triggerSource?: string,
  ) => Promise<{ issued: boolean; invoiceId?: string; skippedReason?: string }>;
  generateInvoicePdf: (
    invoiceId: string,
    correlationId?: string,
  ) => Promise<{ generated: boolean; status: string }>;
  recoverDueDocuments: (
    limit?: number,
    processInlineWhenQueueUnavailable?: boolean,
  ) => Promise<{ scanned: number; queued: number; processedInline: number }>;
}

export interface InvoiceBullWorkerOptions {
  redisUrl?: string;
  concurrency?: number;
  recoveryIntervalMs?: number;
  handlers: InvoiceWorkerProcessorHandlers;
}

export class InvoiceBullWorker {
  private connection: Redis | null = null;
  private worker: Worker<IssueInvoiceForOrderJobData | GenerateInvoicePdfJobData> | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private recoveryInProgress = false;

  constructor(private readonly options: InvoiceBullWorkerOptions) {}

  async start(): Promise<void> {
    if (this.options.redisUrl) {
      const connection = new Redis(this.options.redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });
      connection.on('error', () => undefined);
      this.connection = connection;

      this.worker = new Worker(
        INVOICE_QUEUE_NAME,
        async (job: Job<IssueInvoiceForOrderJobData | GenerateInvoicePdfJobData>) => {
          await this.handleJob(job.name, job.data);
        },
        {
          connection,
          concurrency: this.options.concurrency ?? 5,
        },
      );
      await this.worker.waitUntilReady();
    }

    const intervalMs = this.options.recoveryIntervalMs ?? 5000;
    if (intervalMs > 0) {
      this.recoveryTimer = setInterval(() => {
        void this.runRecoveryTick();
      }, intervalMs);
      this.recoveryTimer.unref();
    }
  }

  async handleJob(
    jobName: string,
    data: IssueInvoiceForOrderJobData | GenerateInvoicePdfJobData,
  ): Promise<void> {
    if (jobName === INVOICE_ISSUE_FOR_ORDER_JOB) {
      const issueData = data as IssueInvoiceForOrderJobData;
      await this.options.handlers.issueInvoiceForOrder(
        issueData.orderId,
        issueData.correlationId,
        issueData.triggerSource,
      );
      return;
    }

    if (jobName === INVOICE_GENERATE_PDF_JOB) {
      const pdfData = data as GenerateInvoicePdfJobData;
      await this.options.handlers.generateInvoicePdf(pdfData.invoiceId, pdfData.correlationId);
    }
  }

  async runRecoveryTick(): Promise<{ scanned: number; queued: number; processedInline: number }> {
    if (this.recoveryInProgress) {
      return { scanned: 0, queued: 0, processedInline: 0 };
    }

    this.recoveryInProgress = true;
    try {
      return await this.options.handlers.recoverDueDocuments(25, true);
    } finally {
      this.recoveryInProgress = false;
    }
  }

  async close(): Promise<void> {
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }
    if (this.worker) {
      await this.worker.close();
      this.worker = null;
    }
    if (this.connection) {
      this.connection.disconnect();
      this.connection = null;
    }
  }
}
