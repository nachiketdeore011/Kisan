import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../config/app.config';
import { CreditNoteModule } from '../credit-notes/credit-note.module';
import { NotificationModule } from '../notifications/notification.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { MockPaymentGatewayProvider } from './gateway/mock-payment-gateway.provider';
import { PaymentGatewayResponseValidator } from './gateway/payment-gateway-response.validator';
import {
  PAYMENT_GATEWAY_PROVIDERS,
  type PaymentGateway,
} from './gateway/payment-gateway.interface';
import { PaymentGatewayRegistry } from './gateway/payment-gateway.registry';
import { PaymentAccessPolicy } from './payment-access.policy';
import { PaymentController } from './payment.controller';
import { PaymentLifecycleService } from './payment-lifecycle.service';
import { PaymentRepository } from './payment.repository';
import { PaymentService } from './payment.service';
import { MockPaymentWebhookAdapter } from './webhooks/mock-payment-webhook.adapter';
import { PaymentWebhookAdminController } from './webhooks/payment-webhook-admin.controller';
import { PaymentWebhookProcessorService } from './webhooks/payment-webhook-processor.service';
import { PaymentWebhookQueueService } from './webhooks/payment-webhook.queue';
import { PaymentWebhookRegistry } from './webhooks/payment-webhook.registry';
import { PaymentWebhookRepository } from './webhooks/payment-webhook.repository';
import {
  PAYMENT_WEBHOOK_ADAPTERS,
  type PaymentWebhookAdapter,
} from './webhooks/payment-webhook.interface';
import { PaymentWebhookController } from './webhooks/payment-webhook.controller';
import { WebhookExceptionFilter } from './webhooks/webhook-exception.filter';
import { WebhookRateLimitGuard } from './webhooks/webhook-rate-limit.guard';
import { RefundAccessPolicy } from './refunds/refund-access.policy';
import { RefundAdminController } from './refunds/refund-admin.controller';
import { RefundCustomerController } from './refunds/refund-customer.controller';
import { RefundExceptionFilter } from './refunds/refund-exception.filter';
import { RefundLifecycleService } from './refunds/refund-lifecycle.service';
import { RefundRateLimitGuard } from './refunds/refund-rate-limit.guard';
import { RefundQueueService } from './refunds/refund.queue';
import { RefundRepository } from './refunds/refund.repository';
import { RefundService } from './refunds/refund.service';

@Module({
  imports: [CreditNoteModule, PromotionsModule, NotificationModule],
  controllers: [
    PaymentController,
    PaymentWebhookController,
    PaymentWebhookAdminController,
    RefundAdminController,
    RefundCustomerController,
  ],
  providers: [
    PaymentRepository,
    PaymentLifecycleService,
    PaymentAccessPolicy,
    PaymentGatewayResponseValidator,
    {
      provide: PAYMENT_GATEWAY_PROVIDERS,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): PaymentGateway[] => {
        const appCfg = configService.get<AppConfig>('app');
        if (appCfg?.environment === 'development' || appCfg?.environment === 'test') {
          return [new MockPaymentGatewayProvider(configService)];
        }
        return [];
      },
    },
    PaymentGatewayRegistry,
    PaymentService,
    PaymentWebhookRepository,
    PaymentWebhookQueueService,
    WebhookRateLimitGuard,
    WebhookExceptionFilter,
    {
      provide: PAYMENT_WEBHOOK_ADAPTERS,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): PaymentWebhookAdapter[] => {
        const appCfg = configService.get<AppConfig>('app');
        if (appCfg?.environment === 'development' || appCfg?.environment === 'test') {
          return [new MockPaymentWebhookAdapter(configService)];
        }
        return [];
      },
    },
    PaymentWebhookRegistry,
    PaymentWebhookProcessorService,
    RefundRepository,
    RefundLifecycleService,
    RefundAccessPolicy,
    RefundQueueService,
    RefundExceptionFilter,
    RefundRateLimitGuard,
    RefundService,
  ],
  exports: [
    PaymentService,
    PaymentLifecycleService,
    PaymentGatewayRegistry,
    PaymentGatewayResponseValidator,
    PaymentWebhookProcessorService,
    PaymentWebhookRegistry,
    PaymentWebhookRepository,
    PaymentWebhookQueueService,
    RefundService,
    RefundLifecycleService,
    RefundRepository,
    RefundQueueService,
  ],
})
export class PaymentModule {}
