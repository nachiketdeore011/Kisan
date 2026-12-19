import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { CartController } from './cart.controller';
import { CartService } from './cart.service';
import { WishlistController } from './wishlist.controller';

@Module({
  imports: [InventoryModule, PromotionsModule],
  controllers: [CartController, WishlistController],
  providers: [CartService],
  exports: [CartService],
})
export class CartModule {}
