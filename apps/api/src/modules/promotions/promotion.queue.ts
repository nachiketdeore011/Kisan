import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { AppConfig } from '../../config/app.config';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';

export const PROMOTION_QUEUE_NAME = 'kisan-promotions';
export const PROMOTION_EXPIRE_RESERVATIONS_JOB = 'promotions.expire_reservations';

export interface ExpirePromotionReservationsJobData {
  triggeredAt: string;
  limit?: number;
}

@Injectable()
export class PromotionQueueService implements OnModuleDestroy {
  private queue: Queue<ExpirePromotionReservationsJobData> | null = null;
  private connection: Redis | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async enqueueReservationSweep(limit = 100): Promise<boolean> {
    try {
      const queue = await this.getOrCreateQueue();
      if (!queue) {
        return false;
      }
      await queue.add(
        PROMOTION_EXPIRE_RESERVATIONS_JOB,
        { triggeredAt: new Date().toISOString(), limit },
        {
          removeOnComplete: { count: 200 },
          removeOnFail: { count: 200 },
        },
      );
      return true;
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'PromotionQueueService',
        action: 'enqueue_reservation_sweep_failed',
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      await this.resetConnections();
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.resetConnections();
  }

  private async getOrCreateQueue(): Promise<Queue<ExpirePromotionReservationsJobData> | null> {
    if (this.queue) return this.queue;
    const appCfg = this.configService.get<AppConfig>('app');
    const redisUrl = appCfg?.redisUrl;
    if (!redisUrl) return null;

    this.connection = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
    });
    await this.connection.connect();
    this.queue = new Queue<ExpirePromotionReservationsJobData>(PROMOTION_QUEUE_NAME, {
      connection: this.connection as unknown as import('bullmq').ConnectionOptions,
    });
    return this.queue;
  }

  private async resetConnections(): Promise<void> {
    try {
      if (this.queue) {
        await this.queue.close();
      }
    } catch {
      // ignore close failures
    } finally {
      this.queue = null;
    }

    try {
      if (this.connection) {
        await this.connection.quit();
      }
    } catch {
      // ignore quit failures
    } finally {
      this.connection = null;
    }
  }
}
