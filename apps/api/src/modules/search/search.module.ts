import { Module } from '@nestjs/common';
import { InventoryModule } from '../inventory/inventory.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  imports: [InventoryModule],
  controllers: [SearchController],
  providers: [SearchService],
  exports: [SearchService],
})
export class SearchModule {}
