import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { StandardErrorExceptionFilter } from '../../common/filters/standard-error-exception.filter';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { LocalizationService } from './localization.service';

@ApiTags('Localization (en / mr / hi)')
@UseFilters(StandardErrorExceptionFilter)
@Controller()
export class LocalizationController {
  constructor(private readonly service: LocalizationService) {}

  @Get('localization/locales')
  listLocales() {
    return this.service.listLocales();
  }

  @Get('localization/products/:productId')
  getProduct(
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Query('locale') locale?: string,
  ) {
    return this.service.getLocalizedProduct(productId, locale);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Put('admin/localization/products/:productId/:locale')
  upsertProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
    @Param('locale') locale: string,
    @Body()
    body: {
      name: string;
      shortDescription: string;
      description: string;
      seoTitle?: string;
      seoDescription?: string;
    },
  ) {
    return this.service.upsertProductTranslation(actor, productId, locale, body);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('admin/localization/product-translations/:id/approve')
  @HttpCode(HttpStatus.OK)
  approveProduct(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.approveProductTranslation(actor, id);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('admin/localization/coverage')
  coverage(@CurrentActor() actor: AuthenticatedActor) {
    return this.service.getCoverageReport(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Put('admin/localization/categories/:categoryId/:locale')
  upsertCategory(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('categoryId', new ParseUUIDPipe({ version: '4' })) categoryId: string,
    @Param('locale') locale: string,
    @Body() body: { name: string; description?: string; seoTitle?: string; seoDescription?: string },
  ) {
    return this.service.upsertCategoryTranslation(actor, categoryId, locale, body);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('admin/localization/category-translations/:id/approve')
  @HttpCode(HttpStatus.OK)
  approveCategory(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    return this.service.approveCategoryTranslation(actor, id);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Patch('admin/localization/locales/:code')
  updateLocale(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('code') code: string,
    @Body() body: { isActive?: boolean; isDefault?: boolean },
  ) {
    return this.service.updateLocaleConfig(actor, code, body);
  }
}
