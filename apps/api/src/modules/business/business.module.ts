import { Module } from '@nestjs/common';
import { CreditNoteModule } from '../credit-notes/credit-note.module';
import { InvoiceModule } from '../invoices/invoice.module';
import { NotificationModule } from '../notifications/notification.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { BusinessAccessPolicy } from './business-access.policy';
import { BusinessAdminController } from './business-admin.controller';
import { BusinessCommerceService } from './business-commerce.service';
import { BusinessCustomerController } from './business-customer.controller';
import { BusinessExceptionFilter } from './business-exception.filter';
import { BusinessLifecycleService } from './business-lifecycle.service';
import { BusinessNotificationService } from './business-notification.service';
import { BusinessOnboardingService } from './business-onboarding.service';
import { BusinessPricingService } from './business-pricing.service';
import { BusinessRepository } from './business.repository';

@Module({
  imports: [NotificationModule, InvoiceModule, CreditNoteModule, PromotionsModule],
  controllers: [BusinessCustomerController, BusinessAdminController],
  providers: [
    BusinessRepository,
    BusinessAccessPolicy,
    BusinessLifecycleService,
    BusinessPricingService,
    BusinessNotificationService,
    BusinessOnboardingService,
    BusinessCommerceService,
    BusinessExceptionFilter,
  ],
  exports: [
    BusinessPricingService,
    BusinessLifecycleService,
    BusinessAccessPolicy,
    BusinessRepository,
  ],
})
export class BusinessModule {}
