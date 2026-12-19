import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CREDIT_NOTE_EVALUATE_REFUND_JOB,
  CREDIT_NOTE_GENERATE_PDF_JOB,
  CREDIT_NOTE_ISSUE_JOB,
  CREDIT_NOTE_QUEUE_NAME,
  type EvaluateRefundCreditNoteJobData,
  type GenerateCreditNotePdfJobData,
  type IssueCreditNoteJobData,
} from '@kisan/contracts';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { AppConfig } from '../../config/app.config';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';

@Injectable()
export class CreditNoteQueueService implements OnModuleDestroy {
  private queue: Queue<
    IssueCreditNoteJobData | GenerateCreditNotePdfJobData | EvaluateRefundCreditNoteJobData
  > | null = null;
  private connection: Redis | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async enqueueIssueCreditNote(data: IssueCreditNoteJobData): Promise<boolean> {
    try {
      const queue = await this.getOrCreateQueue();
      if (!queue) {
        return false;
      }

      await queue.add(CREDIT_NOTE_ISSUE_JOB, data, {
        jobId: `cn_issue_${data.creditNoteId}`,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'CreditNoteQueueService',
        action: 'enqueue_issue_credit_note_failed',
        creditNoteId: data.creditNoteId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      await this.resetConnections();
      return false;
    }
  }

  async enqueuePdfGeneration(
    data: GenerateCreditNotePdfJobData,
    options?: { delayMs?: number; attemptSequence?: number },
  ): Promise<boolean> {
    try {
      const queue = await this.getOrCreateQueue();
      if (!queue) {
        return false;
      }

      const seq = options?.attemptSequence ?? 0;
      await queue.add(CREDIT_NOTE_GENERATE_PDF_JOB, data, {
        jobId: `cn_pdf_${data.creditNoteId}_seq_${seq}`,
        delay: options?.delayMs,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'CreditNoteQueueService',
        action: 'enqueue_cn_pdf_failed_falling_back_to_recovery',
        creditNoteId: data.creditNoteId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      await this.resetConnections();
      return false;
    }
  }

  async enqueueEvaluateRefundEligibility(data: EvaluateRefundCreditNoteJobData): Promise<boolean> {
    try {
      const queue = await this.getOrCreateQueue();
      if (!queue) {
        return false;
      }

      await queue.add(CREDIT_NOTE_EVALUATE_REFUND_JOB, data, {
        jobId: `cn_eval_refund_${data.refundId}`,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch {
      await this.resetConnections();
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.resetConnections();
  }

  private async getOrCreateQueue() {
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
      this.queue = new Queue(CREDIT_NOTE_QUEUE_NAME, { connection });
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
