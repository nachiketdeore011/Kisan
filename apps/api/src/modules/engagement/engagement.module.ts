import { Module } from '@nestjs/common';
import { CartModule } from '../cart/cart.module';
import { EngagementAdminController } from './engagement-admin.controller';
import { EngagementCustomerController } from './engagement-customer.controller';
import { EngagementService } from './engagement.service';

@Module({
  imports: [CartModule],
  controllers: [EngagementCustomerController, EngagementAdminController],
  providers: [EngagementService],
  exports: [EngagementService],
})
export class EngagementModule {}
