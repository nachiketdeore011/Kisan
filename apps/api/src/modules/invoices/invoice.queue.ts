import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  type GenerateInvoicePdfJobData,
  INVOICE_GENERATE_PDF_JOB,
  INVOICE_ISSUE_FOR_ORDER_JOB,
  INVOICE_QUEUE_NAME,
  type IssueInvoiceForOrderJobData,
} from '@kisan/contracts';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import type { AppConfig } from '../../config/app.config';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';

@Injectable()
export class InvoiceQueueService implements OnModuleDestroy {
  private queue: Queue<IssueInvoiceForOrderJobData | GenerateInvoicePdfJobData> | null = null;
  private connection: Redis | null = null;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async enqueueOrderInvoiceIssuance(data: IssueInvoiceForOrderJobData): Promise<boolean> {
    try {
      const queue = await this.getOrCreateQueue();
      if (!queue) {
        return false;
      }

      await queue.add(INVOICE_ISSUE_FOR_ORDER_JOB, data, {
        jobId: `invoice_issue_${data.orderId}`,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'InvoiceQueueService',
        action: 'enqueue_order_invoice_failed',
        orderId: data.orderId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      await this.resetConnections();
      return false;
    }
  }

  async enqueuePdfGeneration(
    data: GenerateInvoicePdfJobData,
    options?: { delayMs?: number; attemptSequence?: number },
  ): Promise<boolean> {
    try {
      const queue = await this.getOrCreateQueue();
      if (!queue) {
        return false;
      }

      const seq = options?.attemptSequence ?? 0;
      await queue.add(INVOICE_GENERATE_PDF_JOB, data, {
        jobId: `invoice_pdf_${data.invoiceId}_seq_${seq}`,
        delay: options?.delayMs,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 1000 },
      });
      return true;
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'InvoiceQueueService',
        action: 'enqueue_pdf_generation_failed_falling_back_to_recovery',
        invoiceId: data.invoiceId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      await this.resetConnections();
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.resetConnections();
  }

  private async getOrCreateQueue(): Promise<Queue<
    IssueInvoiceForOrderJobData | GenerateInvoicePdfJobData
  > | null> {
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
      this.queue = new Queue(INVOICE_QUEUE_NAME, { connection });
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
