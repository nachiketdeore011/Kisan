import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { NotificationModule } from '../notifications/notification.module';
import { PaymentModule } from '../payments/payment.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { OrderCheckoutService } from './order-checkout.service';
import { OrderLifecycleService } from './order-lifecycle.service';
import { OrdersAdminController } from './orders-admin.controller';
import { OrdersCustomerController } from './orders-customer.controller';
import { OrdersService } from './orders.service';

@Module({
  imports: [InventoryModule, PromotionsModule, PaymentModule, NotificationModule],
  controllers: [OrdersCustomerController, OrdersAdminController],
  providers: [OrderLifecycleService, OrderCheckoutService, OrdersService],
  exports: [OrderLifecycleService, OrderCheckoutService, OrdersService],
})
export class OrdersModule {}
