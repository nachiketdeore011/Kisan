import { Module } from '@nestjs/common';
import { BusinessPricingService } from '../business/business-pricing.service';
import { NotificationModule } from '../notifications/notification.module';
import { PromotionAccessPolicy } from './promotion-access.policy';
import { PromotionAdminController } from './promotion-admin.controller';
import { PromotionAdminService } from './promotion-admin.service';
import { PromotionCustomerController } from './promotion-customer.controller';
import { PromotionEngineService } from './promotion-engine.service';
import { PromotionExceptionFilter } from './promotion-exception.filter';
import { PromotionLifecycleService } from './promotion-lifecycle.service';
import { PromotionNotificationService } from './promotion-notification.service';
import { PromotionQueueService } from './promotion.queue';
import { PromotionRateLimitService } from './promotion-rate-limit.service';
import { PromotionRepository } from './promotion.repository';
import { PromotionService } from './promotion.service';
import { PromotionUsageService } from './promotion-usage.service';

@Module({
  imports: [NotificationModule],
  controllers: [PromotionCustomerController, PromotionAdminController],
  providers: [
    BusinessPricingService,
    PromotionRepository,
    PromotionAccessPolicy,
    PromotionLifecycleService,
    PromotionEngineService,
    PromotionUsageService,
    PromotionRateLimitService,
    PromotionQueueService,
    PromotionNotificationService,
    PromotionExceptionFilter,
    PromotionService,
    PromotionAdminService,
  ],
  exports: [
    PromotionRepository,
    PromotionEngineService,
    PromotionUsageService,
    PromotionLifecycleService,
    PromotionService,
    PromotionQueueService,
  ],
})
export class PromotionsModule {}
