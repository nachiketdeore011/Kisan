import 'reflect-metadata';
import { Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { appConfig, type AppConfig } from './config/app.config';
import { validateEnv } from './config/env.schema';
import { DatabaseModule } from './database/database.module';
import type { RefundStatus } from './generated/prisma/client';
import { CreditNoteModule } from './modules/credit-notes/credit-note.module';
import { CreditNoteService } from './modules/credit-notes/credit-note.service';
import { InvoiceModule } from './modules/invoices/invoice.module';
import { InvoiceService } from './modules/invoices/invoice.service';
import { NotificationModule } from './modules/notifications/notification.module';
import { NotificationService } from './modules/notifications/notification.service';
import { PaymentModule } from './modules/payments/payment.module';
import { PromotionsModule } from './modules/promotions/promotions.module';
import { PromotionUsageService } from './modules/promotions/promotion-usage.service';
import { RefundService } from './modules/payments/refunds/refund.service';
import {
  PaymentWebhookProcessorService,
  type ProcessWebhookOutcome,
} from './modules/payments/webhooks/payment-webhook-processor.service';
import { StructuredLoggerService } from './shared/logger/structured-logger.service';
import { SharedModule } from './shared/shared.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
      load: [appConfig],
    }),
    SharedModule,
    DatabaseModule,
    PaymentModule,
    InvoiceModule,
    CreditNoteModule,
    NotificationModule,
    PromotionsModule,
  ],
})
export class PaymentWebhookWorkerAppModule implements OnModuleDestroy {
  constructor(private readonly logger: StructuredLoggerService) {}

  onModuleDestroy(): void {
    this.logger.log(
      'Payment webhook, refund, invoice & credit note worker application context shutting down.',
      'Lifecycle',
    );
  }
}

export interface PaymentWebhookWorkerRuntime {
  redisUrl?: string;
  processEvent: (eventId: string, correlationId?: string) => Promise<ProcessWebhookOutcome>;
  recoverDueEvents: (
    limit?: number,
    processInlineWhenQueueUnavailable?: boolean,
  ) => Promise<{ scanned: number; queued: number; processedInline: number }>;
  processRefund: (
    refundId: string,
    correlationId?: string,
  ) => Promise<{ claimed: boolean; status: RefundStatus }>;
  recoverDueRefunds: (
    limit?: number,
    processInlineWhenQueueUnavailable?: boolean,
  ) => Promise<{ scanned: number; queued: number; processedInline: number }>;
  issueInvoiceForOrder: (
    orderId: string,
    correlationId?: string,
    triggerSource?: string,
  ) => Promise<{ issued: boolean; invoiceId?: string; skippedReason?: string }>;
  generateInvoicePdf: (
    invoiceId: string,
    correlationId?: string,
  ) => Promise<{ generated: boolean; status: string }>;
  recoverDueInvoiceDocuments: (
    limit?: number,
    processInlineWhenQueueUnavailable?: boolean,
  ) => Promise<{ scanned: number; queued: number; processedInline: number }>;
  issueCreditNote: (
    creditNoteId: string,
    correlationId?: string,
    actorUserId?: string,
  ) => Promise<{ issued: boolean; status: string }>;
  generateCreditNotePdf: (
    creditNoteId: string,
    correlationId?: string,
  ) => Promise<{ generated: boolean; status: string }>;
  evaluateRefundCreditNoteEligibility: (
    refundId: string,
    correlationId?: string,
  ) => Promise<{ eligible: boolean }>;
  recoverDueCreditNoteDocuments: (
    limit?: number,
    processInlineWhenQueueUnavailable?: boolean,
  ) => Promise<{ scanned: number; queued: number; processedInline: number }>;
  processNotificationDelivery: (
    notificationId: string,
    correlationId?: string,
  ) => Promise<{ processed: boolean; status: string }>;
  expirePromotionReservations: (limit?: number) => Promise<{ expiredCount: number }>;
  close: () => Promise<void>;
}

export async function bootstrapPaymentWebhookWorkerRuntime(): Promise<PaymentWebhookWorkerRuntime> {
  const ctx = await NestFactory.createApplicationContext(PaymentWebhookWorkerAppModule, {
    bufferLogs: true,
  });
  ctx.enableShutdownHooks();

  const webhookProcessor = ctx.get(PaymentWebhookProcessorService);
  const refundService = ctx.get(RefundService);
  const invoiceService = ctx.get(InvoiceService);
  const creditNoteService = ctx.get(CreditNoteService);
  const notificationService = ctx.get(NotificationService);
  const promotionUsageService = ctx.get(PromotionUsageService);
  const configService = ctx.get(ConfigService);
  const appCfg = configService.get<AppConfig>('app');

  return {
    redisUrl: appCfg?.redisUrl,
    processEvent: (eventId, correlationId) =>
      webhookProcessor.processEventById(eventId, correlationId),
    recoverDueEvents: (limit, processInlineWhenQueueUnavailable) =>
      webhookProcessor.recoverDueEvents(limit, processInlineWhenQueueUnavailable),
    processRefund: (refundId, correlationId) =>
      refundService.processApprovedRefund(refundId, correlationId),
    recoverDueRefunds: (limit, processInlineWhenQueueUnavailable) =>
      refundService.recoverDueRefunds(limit, processInlineWhenQueueUnavailable),
    issueInvoiceForOrder: (orderId, correlationId, triggerSource) =>
      invoiceService.processAutomaticOrderIssuance(orderId, correlationId, triggerSource),
    generateInvoicePdf: (invoiceId, correlationId) =>
      invoiceService.processInvoiceDocumentGeneration(invoiceId, correlationId),
    recoverDueInvoiceDocuments: (limit, processInlineWhenQueueUnavailable) =>
      invoiceService.recoverDueInvoiceDocuments(limit, processInlineWhenQueueUnavailable),
    issueCreditNote: (creditNoteId, correlationId, actorUserId) =>
      creditNoteService.processBackgroundIssuance(creditNoteId, correlationId, actorUserId),
    generateCreditNotePdf: (creditNoteId, correlationId) =>
      creditNoteService.processCreditNoteDocumentGeneration(creditNoteId, correlationId),
    evaluateRefundCreditNoteEligibility: (refundId, correlationId) =>
      creditNoteService.evaluateRefundCreditNoteEligibility(refundId, correlationId),
    recoverDueCreditNoteDocuments: (limit, processInlineWhenQueueUnavailable) =>
      creditNoteService.recoverDueCreditNoteDocuments(limit, processInlineWhenQueueUnavailable),
    processNotificationDelivery: (notificationId, correlationId) =>
      notificationService.processNotificationDeliveryJob(notificationId, correlationId),
    expirePromotionReservations: (limit) =>
      promotionUsageService.expireAbandonedReservations(limit),
    close: () => ctx.close(),
  };
}
