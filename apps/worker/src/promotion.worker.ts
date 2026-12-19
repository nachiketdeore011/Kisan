import { type Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';

const PROMOTION_QUEUE_NAME = 'kisan-promotions';
const PROMOTION_EXPIRE_RESERVATIONS_JOB = 'promotions.expire_reservations';

export interface ExpirePromotionJobData {
  triggeredAt: string;
  limit?: number;
}

export interface PromotionWorkerHandlers {
  expirePromotionReservations: (limit?: number) => Promise<{ expiredCount: number }>;
}

export class PromotionBullWorker {
  private connection: Redis | null = null;
  private worker: Worker<ExpirePromotionJobData> | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly options: {
      redisUrl?: string;
      handlers: PromotionWorkerHandlers;
    },
  ) {}

  async start(): Promise<void> {
    if (!this.options.redisUrl) {
      return;
    }

    const connection = new Redis(this.options.redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
    connection.on('error', () => undefined);
    this.connection = connection;

    this.worker = new Worker(
      PROMOTION_QUEUE_NAME,
      async (job: Job<ExpirePromotionJobData>) => {
        if (job.name === PROMOTION_EXPIRE_RESERVATIONS_JOB) {
          await this.options.handlers.expirePromotionReservations(job.data.limit ?? 100);
        }
      },
      {
        connection: connection as unknown as import('bullmq').ConnectionOptions,
        concurrency: 2,
      },
    );

    this.timer = setInterval(() => {
      void this.runRecoveryTick().catch(() => undefined);
    }, 60_000);
  }

  async runRecoveryTick(limit = 100): Promise<{ expiredCount: number }> {
    return this.options.handlers.expirePromotionReservations(limit);
  }

  async close(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.worker) {
      await this.worker.close().catch(() => undefined);
      this.worker = null;
    }
    if (this.connection) {
      await this.connection.quit().catch(() => undefined);
      this.connection = null;
    }
  }
}
