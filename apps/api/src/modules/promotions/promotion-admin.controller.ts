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
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { PromotionAdminService } from './promotion-admin.service';
import { PromotionExceptionFilter } from './promotion-exception.filter';
import {
  CreateCouponDto,
  CreatePromotionCampaignDto,
  ListAdminCampaignsQueryDto,
  ListAdminCouponsQueryDto,
  ListPromotionUsageQueryDto,
  PromotionDecisionDto,
  PromotionErrorEnvelopeDto,
  PromotionRequiredReasonDto,
  UpdateCouponDto,
  UpdatePromotionCampaignDto,
} from './dto/promotion.dto';

@ApiTags('Admin Promotions, Coupons & Analytics')
@ApiBearerAuth('bearer')
@UseFilters(PromotionExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/promotions')
export class PromotionAdminController {
  constructor(private readonly adminService: PromotionAdminService) {}

  @Post('campaigns')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a draft promotional campaign with rules' })
  @ApiCreatedResponse()
  @ApiBadRequestResponse({ type: PromotionErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: PromotionErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: PromotionErrorEnvelopeDto })
  createCampaign(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreatePromotionCampaignDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.createCampaign(actor, dto, correlationId);
  }

  @Get('campaigns')
  @ApiOperation({ summary: 'List promotional campaigns with filtering and pagination' })
  @ApiOkResponse()
  listCampaigns(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListAdminCampaignsQueryDto,
  ) {
    return this.adminService.listCampaigns(actor, query);
  }

  @Get('campaigns/:campaignId')
  @ApiOperation({ summary: 'Inspect promotional campaign details, rules, and approval history' })
  @ApiNotFoundResponse({ type: PromotionErrorEnvelopeDto })
  getCampaignById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('campaignId', new ParseUUIDPipe({ version: '4' })) campaignId: string,
  ) {
    return this.adminService.getCampaignById(actor, campaignId);
  }

  @Patch('campaigns/:campaignId')
  @ApiOperation({ summary: 'Update promotional campaign configuration and rules' })
  updateCampaign(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('campaignId', new ParseUUIDPipe({ version: '4' })) campaignId: string,
    @Body() dto: UpdatePromotionCampaignDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.updateCampaign(actor, campaignId, dto, correlationId);
  }

  @Post('campaigns/:campaignId/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit draft campaign for MAIN_ADMIN approval' })
  submitCampaign(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('campaignId', new ParseUUIDPipe({ version: '4' })) campaignId: string,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.submitCampaign(actor, campaignId, correlationId);
  }

  @Post('campaigns/:campaignId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve a submitted promotional campaign (MAIN_ADMIN only)' })
  @ApiForbiddenResponse({ type: PromotionErrorEnvelopeDto })
  @ApiConflictResponse({ type: PromotionErrorEnvelopeDto })
  approveCampaign(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('campaignId', new ParseUUIDPipe({ version: '4' })) campaignId: string,
    @Body() dto: PromotionDecisionDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.approveCampaign(actor, campaignId, dto, correlationId);
  }

  @Post('campaigns/:campaignId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a promotional campaign proposal (MAIN_ADMIN only)' })
  rejectCampaign(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('campaignId', new ParseUUIDPipe({ version: '4' })) campaignId: string,
    @Body() dto: PromotionRequiredReasonDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.rejectCampaign(actor, campaignId, dto, correlationId);
  }

  @Post('campaigns/:campaignId/pause')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Immediately pause an active or scheduled promotional campaign' })
  pauseCampaign(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('campaignId', new ParseUUIDPipe({ version: '4' })) campaignId: string,
    @Body() dto: PromotionRequiredReasonDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.pauseCampaign(actor, campaignId, dto, correlationId);
  }

  @Post('campaigns/:campaignId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a promotional campaign and revoke linked coupons' })
  cancelCampaign(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('campaignId', new ParseUUIDPipe({ version: '4' })) campaignId: string,
    @Body() dto: PromotionRequiredReasonDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.cancelCampaign(actor, campaignId, dto, correlationId);
  }

  @Post('coupons')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a normalized coupon code under a campaign' })
  @ApiCreatedResponse()
  createCoupon(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateCouponDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.createCoupon(actor, dto, correlationId);
  }

  @Get('coupons')
  @ApiOperation({ summary: 'List promotional coupons with filtering and pagination' })
  listCoupons(@CurrentActor() actor: AuthenticatedActor, @Query() query: ListAdminCouponsQueryDto) {
    return this.adminService.listCoupons(actor, query);
  }

  @Get('coupons/:couponId')
  @ApiOperation({ summary: 'Retrieve coupon configuration and approval history' })
  getCouponById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('couponId', new ParseUUIDPipe({ version: '4' })) couponId: string,
  ) {
    return this.adminService.getCouponById(actor, couponId);
  }

  @Patch('coupons/:couponId')
  @ApiOperation({ summary: 'Update coupon configuration or usage limits' })
  updateCoupon(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('couponId', new ParseUUIDPipe({ version: '4' })) couponId: string,
    @Body() dto: UpdateCouponDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.updateCoupon(actor, couponId, dto, correlationId);
  }

  @Post('coupons/:couponId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve and activate a coupon code (MAIN_ADMIN only)' })
  approveCoupon(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('couponId', new ParseUUIDPipe({ version: '4' })) couponId: string,
    @Body() dto: PromotionDecisionDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.approveCoupon(actor, couponId, dto, correlationId);
  }

  @Post('coupons/:couponId/pause')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pause an active coupon code' })
  pauseCoupon(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('couponId', new ParseUUIDPipe({ version: '4' })) couponId: string,
    @Body() dto: PromotionRequiredReasonDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.pauseCoupon(actor, couponId, dto, correlationId);
  }

  @Post('coupons/:couponId/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Permanently revoke a coupon code' })
  revokeCoupon(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('couponId', new ParseUUIDPipe({ version: '4' })) couponId: string,
    @Body() dto: PromotionRequiredReasonDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.adminService.revokeCoupon(actor, couponId, dto, correlationId);
  }

  @Get('usage')
  @ApiOperation({ summary: 'List promotion/coupon usage reservations and redemptions' })
  listUsages(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListPromotionUsageQueryDto,
  ) {
    return this.adminService.listUsages(actor, query);
  }

  @Get('analytics')
  @ApiOperation({ summary: 'Aggregate accurate promotion performance metrics' })
  getAnalytics(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListPromotionUsageQueryDto,
  ) {
    return this.adminService.getAnalytics(actor, query);
  }

  @Get(':promotionId/history')
  @ApiOperation({
    summary: 'Retrieve immutable approval and audit history for a campaign or coupon',
  })
  getPromotionHistory(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('promotionId', new ParseUUIDPipe({ version: '4' })) promotionId: string,
  ) {
    return this.adminService.getPromotionHistory(actor, promotionId);
  }
}
