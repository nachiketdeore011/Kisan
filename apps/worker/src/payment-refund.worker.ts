import { PAYMENT_REFUND_QUEUE_NAME, type PaymentRefundJobData } from '@kisan/contracts';
import { type Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';

export interface RefundWorkerProcessorHandlers {
  processRefund: (
    refundId: string,
    correlationId?: string,
  ) => Promise<{ claimed: boolean; status: string }>;
  recoverDueRefunds: (
    limit?: number,
    processInlineWhenQueueUnavailable?: boolean,
  ) => Promise<{ scanned: number; queued: number; processedInline: number }>;
}

export interface PaymentRefundBullWorkerOptions {
  redisUrl?: string;
  concurrency?: number;
  recoveryIntervalMs?: number;
  handlers: RefundWorkerProcessorHandlers;
}

/**
 * BullMQ worker + durable PostgreSQL recovery loop for approved payment refunds.
 */
export class PaymentRefundBullWorker {
  private connection: Redis | null = null;
  private worker: Worker<PaymentRefundJobData> | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private recoveryInProgress = false;

  constructor(private readonly options: PaymentRefundBullWorkerOptions) {}

  async start(): Promise<void> {
    if (this.options.redisUrl) {
      const connection = new Redis(this.options.redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });
      connection.on('error', () => undefined);
      this.connection = connection;

      this.worker = new Worker<PaymentRefundJobData>(
        PAYMENT_REFUND_QUEUE_NAME,
        async (job: Job<PaymentRefundJobData>) => {
          await this.handleJob(job.data);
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

  async handleJob(data: PaymentRefundJobData): Promise<{ claimed: boolean; status: string }> {
    return this.options.handlers.processRefund(data.refundId, data.correlationId);
  }

  async runRecoveryTick(): Promise<{ scanned: number; queued: number; processedInline: number }> {
    if (this.recoveryInProgress) {
      return { scanned: 0, queued: 0, processedInline: 0 };
    }

    this.recoveryInProgress = true;
    try {
      return await this.options.handlers.recoverDueRefunds(25, true);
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
