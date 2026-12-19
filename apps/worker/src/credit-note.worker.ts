import {
  CREDIT_NOTE_EVALUATE_REFUND_JOB,
  CREDIT_NOTE_GENERATE_PDF_JOB,
  CREDIT_NOTE_ISSUE_JOB,
  CREDIT_NOTE_QUEUE_NAME,
  type EvaluateRefundCreditNoteJobData,
  type GenerateCreditNotePdfJobData,
  type IssueCreditNoteJobData,
} from '@kisan/contracts';
import { type Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';

export interface CreditNoteWorkerProcessorHandlers {
  issueCreditNote: (
    creditNoteId: string,
    correlationId?: string,
    actorUserId?: string,
  ) => Promise<{ issued: boolean; status: string }>;
  generateCreditNotePdf: (
    creditNoteId: string,
    correlationId?: string,
  ) => Promise<{ generated: boolean; status: string }>;
  evaluateRefundEligibility: (
    refundId: string,
    correlationId?: string,
  ) => Promise<{ eligible: boolean }>;
  recoverDueDocuments: (
    limit?: number,
    processInlineWhenQueueUnavailable?: boolean,
  ) => Promise<{ scanned: number; queued: number; processedInline: number }>;
}

export interface CreditNoteBullWorkerOptions {
  redisUrl?: string;
  concurrency?: number;
  recoveryIntervalMs?: number;
  handlers: CreditNoteWorkerProcessorHandlers;
}

export class CreditNoteBullWorker {
  private connection: Redis | null = null;
  private worker: Worker<
    IssueCreditNoteJobData | GenerateCreditNotePdfJobData | EvaluateRefundCreditNoteJobData
  > | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private recoveryInProgress = false;

  constructor(private readonly options: CreditNoteBullWorkerOptions) {}

  async start(): Promise<void> {
    if (this.options.redisUrl) {
      const connection = new Redis(this.options.redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });
      connection.on('error', () => undefined);
      this.connection = connection;

      this.worker = new Worker(
        CREDIT_NOTE_QUEUE_NAME,
        async (
          job: Job<
            IssueCreditNoteJobData | GenerateCreditNotePdfJobData | EvaluateRefundCreditNoteJobData
          >,
        ) => {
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
    data: IssueCreditNoteJobData | GenerateCreditNotePdfJobData | EvaluateRefundCreditNoteJobData,
  ): Promise<void> {
    if (jobName === CREDIT_NOTE_ISSUE_JOB) {
      const d = data as IssueCreditNoteJobData;
      await this.options.handlers.issueCreditNote(d.creditNoteId, d.correlationId, d.actorUserId);
      return;
    }

    if (jobName === CREDIT_NOTE_GENERATE_PDF_JOB) {
      const d = data as GenerateCreditNotePdfJobData;
      await this.options.handlers.generateCreditNotePdf(d.creditNoteId, d.correlationId);
      return;
    }

    if (jobName === CREDIT_NOTE_EVALUATE_REFUND_JOB) {
      const d = data as EvaluateRefundCreditNoteJobData;
      await this.options.handlers.evaluateRefundEligibility(d.refundId, d.correlationId);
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
