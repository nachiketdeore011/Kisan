import { Module } from '@nestjs/common';
import { InventoryAccessPolicy } from './inventory-access.policy';
import { InventoryAdminController } from './inventory-admin.controller';
import { InventoryAdminService } from './inventory-admin.service';
import { InventoryStockService } from './inventory-stock.service';

@Module({
  controllers: [InventoryAdminController],
  providers: [InventoryAccessPolicy, InventoryStockService, InventoryAdminService],
  exports: [InventoryStockService, InventoryAdminService],
})
export class InventoryModule {}
