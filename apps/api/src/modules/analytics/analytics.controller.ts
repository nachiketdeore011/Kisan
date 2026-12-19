import { Controller, Get, Header, Query, UseFilters, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { StandardErrorExceptionFilter } from '../../common/filters/standard-error-exception.filter';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { AnalyticsService } from './analytics.service';

@ApiTags('Admin Business Analytics')
@ApiBearerAuth('bearer')
@UseFilters(StandardErrorExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('overview')
  overview(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('channel') channel?: 'B2C' | 'B2B',
  ) {
    return this.analyticsService.getOverview(actor, { period, from, to, channel });
  }

  @Get('sales')
  sales(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('channel') channel?: 'B2C' | 'B2B',
  ) {
    return this.analyticsService.getOverview(actor, { period, from, to, channel });
  }

  @Get('orders')
  orders(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getOverview(actor, { period, from, to });
  }

  @Get('products')
  products(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getProductsReport(actor, { period, from, to });
  }

  @Get('customers')
  customers(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getCustomersReport(actor, { period, from, to });
  }

  @Get('inventory')
  inventory(@CurrentActor() actor: AuthenticatedActor) {
    return this.analyticsService.getInventoryReport(actor);
  }

  @Get('promotions')
  promotions(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getPromotionsReport(actor, { period, from, to });
  }

  @Get('fulfilment')
  fulfilment(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getFulfilmentReport(actor, { period, from, to });
  }

  @Get('business-segments')
  segments(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.getOverview(actor, { period, from, to });
  }

  @Get('export')
  @Header('Content-Type', 'application/json')
  exportCsv(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('period') period?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.analyticsService.exportSummaryCsv(actor, { period, from, to });
  }
}
