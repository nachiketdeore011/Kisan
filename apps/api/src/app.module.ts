import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { RequestLoggingInterceptor } from './common/interceptors/request-logging.interceptor';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { appConfig } from './config/app.config';
import { validateEnv } from './config/env.schema';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './modules/auth/auth.module';
import { CatalogueModule } from './modules/catalogue/catalogue.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { CartModule } from './modules/cart/cart.module';
import { OrdersModule } from './modules/orders/orders.module';
import { SearchModule } from './modules/search/search.module';
import { EngagementModule } from './modules/engagement/engagement.module';
import { AdminOverviewModule } from './modules/admin-overview/admin-overview.module';
import { ContentModule } from './modules/content/content.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AiAssistantModule } from './modules/ai-assistant/ai-assistant.module';
import { RecommendationsModule } from './modules/recommendations/recommendations.module';
import { LocalizationModule } from './modules/localization/localization.module';
import { CreditNoteModule } from './modules/credit-notes/credit-note.module';
import { BusinessModule } from './modules/business/business.module';
import { InvoiceModule } from './modules/invoices/invoice.module';
import { NotificationModule } from './modules/notifications/notification.module';
import { PaymentModule } from './modules/payments/payment.module';
import { PromotionsModule } from './modules/promotions/promotions.module';
import { FulfilmentModule } from './modules/fulfilment/fulfilment.module';
import { SupportModule } from './modules/support/support.module';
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
    HealthModule,
    AuthModule,
    CatalogueModule,
    InventoryModule,
    CartModule,
    OrdersModule,
    SearchModule,
    EngagementModule,
    AdminOverviewModule,
    ContentModule,
    AnalyticsModule,
    AiAssistantModule,
    RecommendationsModule,
    LocalizationModule,
    PaymentModule,
    InvoiceModule,
    CreditNoteModule,
    NotificationModule,
    SupportModule,
    FulfilmentModule,
    PromotionsModule,
    BusinessModule,
  ],
  providers: [
    {
      provide: APP_INTERCEPTOR,
      useClass: RequestLoggingInterceptor,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
  ],
})
export class AppModule implements NestModule, OnModuleDestroy {
  constructor(private readonly logger: StructuredLoggerService) {}

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('{*path}');
  }

  onModuleDestroy(): void {
    this.logger.log('Application module shutting down gracefully.', 'Lifecycle');
  }
}
