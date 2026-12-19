import {
  type DispatchNotificationJobData,
  NOTIFICATION_DISPATCH_JOB,
  NOTIFICATION_QUEUE_NAME,
  NOTIFICATION_RETRY_BACKOFF_DELAY_MS,
  NOTIFICATION_RETRY_JOB,
  type RetryNotificationJobData,
} from '@kisan/contracts';
import { type Job, Worker } from 'bullmq';
import { Redis } from 'ioredis';

export interface NotificationWorkerProcessorHandlers {
  processNotificationDelivery: (
    notificationId: string,
    correlationId?: string,
  ) => Promise<{ processed: boolean; status: string }>;
}

export interface NotificationBullWorkerOptions {
  redisUrl?: string;
  concurrency?: number;
  handlers: NotificationWorkerProcessorHandlers;
}

export function computeExponentialJitterBackoffMs(
  attemptsMade: number,
  baseDelayMs = NOTIFICATION_RETRY_BACKOFF_DELAY_MS,
  maxDelayMs = 60_000,
  randomValue = Math.random(),
): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, Math.max(0, attemptsMade - 1)));
  // Full/half jitter between 50% and 100% of exponential delay prevents retry storms.
  const jitterFactor = 0.5 + randomValue * 0.5;
  return Math.round(exp * jitterFactor);
}

export class NotificationBullWorker {
  private connection: Redis | null = null;
  private worker: Worker<DispatchNotificationJobData | RetryNotificationJobData> | null = null;

  constructor(private readonly options: NotificationBullWorkerOptions) {}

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
      NOTIFICATION_QUEUE_NAME,
      async (job: Job<DispatchNotificationJobData | RetryNotificationJobData>) => {
        await this.handleJob(job.name, job.data);
      },
      {
        connection,
        concurrency: this.options.concurrency ?? 5,
        settings: {
          backoffStrategy: (attemptsMade: number, type?: string) => {
            if (type === 'exponential-jitter' || type === 'exponential') {
              return computeExponentialJitterBackoffMs(attemptsMade);
            }
            return NOTIFICATION_RETRY_BACKOFF_DELAY_MS;
          },
        },
      },
    );
    await this.worker.waitUntilReady();
  }

  async handleJob(
    jobName: string,
    data: DispatchNotificationJobData | RetryNotificationJobData,
  ): Promise<void> {
    if (jobName === NOTIFICATION_RETRY_JOB || jobName === NOTIFICATION_DISPATCH_JOB) {
      await this.options.handlers.processNotificationDelivery(
        data.notificationId,
        data.correlationId,
      );
    }
  }

  async close(): Promise<void> {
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
