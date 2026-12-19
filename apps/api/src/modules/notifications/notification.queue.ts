import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type DispatchNotificationJobData,
  NOTIFICATION_DISPATCH_JOB,
  NOTIFICATION_QUEUE_NAME,
  NOTIFICATION_RETRY_BACKOFF_DELAY_MS,
  NOTIFICATION_RETRY_JOB,
  NOTIFICATION_MAX_RETRIES,
  type RetryNotificationJobData,
} from '@kisan/contracts';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { AppConfig } from '../../config/app.config';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';

@Injectable()
export class NotificationQueueService implements OnModuleDestroy {
  private connection: Redis | null = null;
  private queue: Queue | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: StructuredLoggerService,
  ) {}

  private ensureQueue(): Queue | null {
    const redisUrl = this.configService.get<AppConfig>('app')?.redisUrl;
    if (!redisUrl) {
      return null;
    }

    if (!this.queue) {
      this.connection = new Redis(redisUrl, {
        maxRetriesPerRequest: null,
        enableReadyCheck: false,
      });
      this.connection.on('error', (error: Error) => {
        this.logger.logStructured('warn', {
          context: 'NotificationQueueService',
          action: 'redis_connection_error',
          message: error.message,
        });
      });
      this.queue = new Queue(NOTIFICATION_QUEUE_NAME, { connection: this.connection });
    }

    return this.queue;
  }

  async enqueueRetryNotification(data: RetryNotificationJobData): Promise<boolean> {
    const queue = this.ensureQueue();
    if (!queue) {
      return false;
    }

    try {
      await queue.add(NOTIFICATION_RETRY_JOB, data, {
        jobId: `notif_retry_${data.notificationId}_${Date.now()}`,
        attempts: NOTIFICATION_MAX_RETRIES,
        backoff: {
          type: 'exponential-jitter',
          delay: NOTIFICATION_RETRY_BACKOFF_DELAY_MS,
        },
        removeOnComplete: 500,
        removeOnFail: 1000,
      });
      return true;
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'NotificationQueueService',
        action: 'enqueue_retry_failed',
        notificationId: data.notificationId,
        message: error instanceof Error ? error.message : 'Queue unavailable',
      });
      return false;
    }
  }

  async enqueueDispatchNotification(data: DispatchNotificationJobData): Promise<boolean> {
    const queue = this.ensureQueue();
    if (!queue) {
      return false;
    }

    try {
      await queue.add(NOTIFICATION_DISPATCH_JOB, data, {
        jobId: `notif_dispatch_${data.notificationId}`,
        attempts: NOTIFICATION_MAX_RETRIES,
        backoff: {
          type: 'exponential-jitter',
          delay: NOTIFICATION_RETRY_BACKOFF_DELAY_MS,
        },
        removeOnComplete: 500,
        removeOnFail: 1000,
      });
      return true;
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.queue) {
      await this.queue.close().catch(() => undefined);
      this.queue = null;
    }
    if (this.connection) {
      this.connection.disconnect();
      this.connection = null;
    }
  }
}
