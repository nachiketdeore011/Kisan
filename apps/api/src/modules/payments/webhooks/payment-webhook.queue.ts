import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PAYMENT_WEBHOOK_JOB_NAME,
  PAYMENT_WEBHOOK_QUEUE_NAME,
  type PaymentWebhookJobData,
} from '@kisan/contracts';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { AppConfig } from '../../../config/app.config';
import { StructuredLoggerService } from '../../../shared/logger/structured-logger.service';

export interface EnqueueWebhookOptions {
  delayMs?: number;
  retrySequence?: number;
}

@Injectable()
export class PaymentWebhookQueueService implements OnModuleDestroy {
  private queue: Queue<PaymentWebhookJobData> | null = null;
  private connection: Redis | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async enqueueEvent(
    data: PaymentWebhookJobData,
    options?: EnqueueWebhookOptions,
  ): Promise<boolean> {
    try {
      const queue = await this.getOrCreateQueue();
      if (!queue) {
        return false;
      }

      const seq = options?.retrySequence ?? 0;
      await queue.add(PAYMENT_WEBHOOK_JOB_NAME, data, {
        jobId: `webhook_${data.eventId}_seq_${seq}`,
        delay: options?.delayMs,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'PaymentWebhookQueueService',
        action: 'webhook_enqueue_failed_falling_back_to_durable_recovery',
        eventId: data.eventId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      await this.resetConnections();
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.resetConnections();
  }

  private async getOrCreateQueue(): Promise<Queue<PaymentWebhookJobData> | null> {
    if (this.queue) {
      return this.queue;
    }

    const appCfg = this.configService.get<AppConfig>('app');
    const redisUrl = appCfg?.redisUrl;
    if (!redisUrl) {
      return null;
    }

    const connection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      connectTimeout: 1500,
      lazyConnect: true,
      retryStrategy: () => null,
    });
    connection.on('error', () => undefined);

    try {
      await connection.connect();
      this.connection = connection;
      this.queue = new Queue<PaymentWebhookJobData>(PAYMENT_WEBHOOK_QUEUE_NAME, {
        connection,
      });
      return this.queue;
    } catch {
      connection.disconnect();
      return null;
    }
  }

  private async resetConnections(): Promise<void> {
    const queueToClose = this.queue;
    const connToClose = this.connection;
    this.queue = null;
    this.connection = null;

    if (queueToClose) {
      await queueToClose.close().catch(() => undefined);
    }
    if (connToClose) {
      connToClose.disconnect();
    }
  }
}
