import { Module } from '@nestjs/common';
import { CatalogueAccessPolicy } from './catalogue-access.policy';
import { CatalogueAdminController } from './catalogue-admin.controller';
import { CatalogueAdminService } from './catalogue-admin.service';
import { CataloguePublicController } from './catalogue-public.controller';
import { CatalogueService } from './catalogue.service';

@Module({
  controllers: [CataloguePublicController, CatalogueAdminController],
  providers: [CatalogueAccessPolicy, CatalogueService, CatalogueAdminService],
  exports: [CatalogueService, CatalogueAdminService],
})
export class CatalogueModule {}
