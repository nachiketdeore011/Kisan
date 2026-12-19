import { Module } from '@nestjs/common';
import { NotificationModule } from '../notifications/notification.module';
import { FulfilmentAccessPolicy } from './fulfilment-access.policy';
import { FulfilmentAdminController } from './fulfilment-admin.controller';
import { FulfilmentCustomerController } from './fulfilment-customer.controller';
import { FulfilmentDeliveryController } from './fulfilment-delivery.controller';
import { FulfilmentExceptionFilter } from './fulfilment-exception.filter';
import { FulfilmentLifecycleService } from './fulfilment-lifecycle.service';
import { FulfilmentNotificationService } from './fulfilment-notification.service';
import { FulfilmentPricingService } from './fulfilment-pricing.service';
import { FulfilmentRateLimitService } from './fulfilment-rate-limit.service';
import { FulfilmentVerificationService } from './fulfilment-verification.service';
import { FulfilmentRepository } from './fulfilment.repository';
import { FulfilmentService } from './fulfilment.service';

@Module({
  imports: [NotificationModule],
  controllers: [
    FulfilmentCustomerController,
    FulfilmentDeliveryController,
    FulfilmentAdminController,
  ],
  providers: [
    FulfilmentAccessPolicy,
    FulfilmentExceptionFilter,
    FulfilmentLifecycleService,
    FulfilmentPricingService,
    FulfilmentVerificationService,
    FulfilmentNotificationService,
    FulfilmentRateLimitService,
    FulfilmentRepository,
    FulfilmentService,
  ],
  exports: [FulfilmentService, FulfilmentNotificationService],
})
export class FulfilmentModule {}
