import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { StandardErrorExceptionFilter } from '../../common/filters/standard-error-exception.filter';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { RecommendationsService } from './recommendations.service';

@ApiTags('Recommendations & Demand Forecasting')
@UseFilters(StandardErrorExceptionFilter)
@Controller()
export class RecommendationsController {
  constructor(private readonly service: RecommendationsService) {}

  @Get('recommendations/home')
  home() {
    return this.service.getHomeRecommendations();
  }

  @Get('recommendations/products/:productId/related')
  related(@Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string) {
    return this.service.getRelatedProducts(productId);
  }

  @Get('recommendations/products/:productId/frequently-bought-together')
  fbt(@Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string) {
    return this.service.getFrequentlyBoughtTogether(productId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('recommendations/me/personalized')
  personalized(@CurrentActor() actor: AuthenticatedActor) {
    return this.service.getPersonalized(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('admin/forecasting/overview')
  forecastOverview(@CurrentActor() actor: AuthenticatedActor) {
    return this.service.getForecastOverview(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('admin/forecasting/run')
  runForecast(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('horizonDays') horizonDays?: string,
    @Query('lookbackDays') lookbackDays?: string,
  ) {
    return this.service.runForecast(
      actor,
      horizonDays ? Number(horizonDays) : 14,
      lookbackDays ? Number(lookbackDays) : 60,
    );
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('admin/forecasting/runs')
  listRuns(@CurrentActor() actor: AuthenticatedActor) {
    return this.service.listForecastRuns(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('admin/forecasting/evaluations')
  listEvaluations(@CurrentActor() actor: AuthenticatedActor) {
    return this.service.listForecastRuns(actor);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('admin/forecasting/products/:productId')
  productForecast(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('productId', new ParseUUIDPipe({ version: '4' })) productId: string,
  ) {
    return this.service.getProductForecast(actor, productId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('admin/forecasting/variants/:variantId')
  variantForecast(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('variantId', new ParseUUIDPipe({ version: '4' })) variantId: string,
  ) {
    return this.service.getVariantForecast(actor, variantId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('admin/forecasting/runs/:runId/approve')
  @HttpCode(HttpStatus.OK)
  approveRun(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('runId', new ParseUUIDPipe({ version: '4' })) runId: string,
  ) {
    return this.service.approveForecastRun(actor, runId);
  }
}
