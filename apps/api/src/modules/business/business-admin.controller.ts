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
  Res,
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
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { BusinessCommerceService } from './business-commerce.service';
import { BusinessExceptionFilter } from './business-exception.filter';
import { BusinessOnboardingService } from './business-onboarding.service';
import {
  ApproveBusinessPricingRuleDto,
  AssignBusinessPricingTierDto,
  BusinessDocumentResponseDto,
  BusinessErrorEnvelopeDto,
  BusinessProfileResponseDto,
  CreateBusinessPricingRuleDto,
  CreateBusinessPricingTierDto,
  ListAdminBusinessApplicationsQueryDto,
  ListBusinessPricingHistoryQueryDto,
  RejectBusinessPricingRuleDto,
  ReviewBusinessApplicationDto,
  ReviewBusinessDocumentDto,
  SuspendBusinessAccountDto,
  UpdateBusinessCommerceConfigurationDto,
  UpdateBusinessControlsDto,
  UpdateBusinessPricingRuleDto,
  UpdateBusinessPricingTierDto,
  UpsertBusinessCategoryConfigDto,
  UpsertVariantCommercialControlDto,
} from './dto/business.dto';

@ApiTags('Admin B2B Business & Wholesale Pricing')
@ApiBearerAuth('bearer')
@UseFilters(BusinessExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/business')
export class BusinessAdminController {
  constructor(
    private readonly onboardingService: BusinessOnboardingService,
    private readonly commerceService: BusinessCommerceService,
  ) {}

  @Get('applications')
  @ApiOperation({ summary: 'List B2B business applications for administrative review' })
  @ApiUnauthorizedResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  listApplications(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListAdminBusinessApplicationsQueryDto,
  ) {
    return this.onboardingService.listApplicationsForAdmin(actor, query);
  }

  @Get('applications/:applicationId')
  @ApiOperation({ summary: 'Get detailed B2B business application record' })
  @ApiNotFoundResponse({ type: BusinessErrorEnvelopeDto })
  getApplication(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('applicationId', new ParseUUIDPipe({ version: '4' })) applicationId: string,
  ) {
    return this.onboardingService.getApplicationForAdmin(actor, applicationId);
  }

  @Post('applications/:applicationId/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve, reject, or request additional info for a business application',
  })
  @ApiOkResponse({ type: BusinessProfileResponseDto })
  @ApiBadRequestResponse({ type: BusinessErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  reviewApplication(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('applicationId', new ParseUUIDPipe({ version: '4' })) applicationId: string,
    @Body() dto: ReviewBusinessApplicationDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessProfileResponseDto> {
    return this.onboardingService.reviewApplicationForAdmin(
      actor,
      applicationId,
      dto,
      correlationId,
    );
  }

  @Post(':businessId/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Suspend a B2B business account (MAIN_ADMIN only)' })
  @ApiOkResponse({ type: BusinessProfileResponseDto })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  suspendBusiness(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('businessId', new ParseUUIDPipe({ version: '4' })) businessId: string,
    @Body() dto: SuspendBusinessAccountDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessProfileResponseDto> {
    return this.onboardingService.suspendBusinessAccount(actor, businessId, dto, correlationId);
  }

  @Post(':businessId/reactivate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reactivate a suspended B2B business account (MAIN_ADMIN only)' })
  @ApiOkResponse({ type: BusinessProfileResponseDto })
  reactivateBusiness(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('businessId', new ParseUUIDPipe({ version: '4' })) businessId: string,
    @Body() dto: SuspendBusinessAccountDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessProfileResponseDto> {
    return this.onboardingService.reactivateBusinessAccount(actor, businessId, dto, correlationId);
  }

  @Get(':businessId/documents')
  @ApiOperation({ summary: 'List verification documents for a business profile' })
  @ApiOkResponse({ type: [BusinessDocumentResponseDto] })
  listBusinessDocuments(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('businessId', new ParseUUIDPipe({ version: '4' })) businessId: string,
  ): Promise<BusinessDocumentResponseDto[]> {
    return this.onboardingService.listBusinessDocumentsForAdmin(actor, businessId);
  }

  @Post('documents/:documentId/review')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve or reject a submitted business verification document' })
  @ApiOkResponse({ type: BusinessDocumentResponseDto })
  reviewDocument(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('documentId', new ParseUUIDPipe({ version: '4' })) documentId: string,
    @Body() dto: ReviewBusinessDocumentDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<BusinessDocumentResponseDto> {
    return this.onboardingService.reviewDocumentForAdmin(actor, documentId, dto, correlationId);
  }

  @Get('documents/:documentId/download')
  @ApiProduces('application/octet-stream')
  @ApiOperation({ summary: 'Download business verification document for staff review' })
  async downloadDocument(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('documentId', new ParseUUIDPipe({ version: '4' })) documentId: string,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.onboardingService.downloadDocumentForAdmin(actor, documentId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(HttpStatus.OK).send(file.buffer);
  }

  @Get('pricing-tiers')
  @ApiOperation({ summary: 'List B2B wholesale pricing tiers' })
  listPricingTiers(@CurrentActor() actor: AuthenticatedActor) {
    return this.commerceService.listPricingTiers(actor);
  }

  @Post('pricing-tiers')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a configurable B2B wholesale pricing tier' })
  @ApiCreatedResponse()
  createPricingTier(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateBusinessPricingTierDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.createPricingTier(actor, dto, correlationId);
  }

  @Patch('pricing-tiers/:tierId')
  @ApiOperation({ summary: 'Update a configurable wholesale pricing tier (MAIN_ADMIN only)' })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  updatePricingTier(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('tierId', new ParseUUIDPipe({ version: '4' })) tierId: string,
    @Body() dto: UpdateBusinessPricingTierDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.updatePricingTier(actor, tierId, dto, correlationId);
  }

  @Post('pricing-rules')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Propose a variant-specific wholesale quantity pricing rule' })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  createPricingRuleProposal(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateBusinessPricingRuleDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.createPricingRuleProposal(actor, dto, correlationId);
  }

  @Post('pricing-rules/:ruleId/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Approve a proposed wholesale pricing rule (MAIN_ADMIN only)' })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  approvePricingRule(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ruleId', new ParseUUIDPipe({ version: '4' })) ruleId: string,
    @Body() dto: ApproveBusinessPricingRuleDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.approvePricingRule(actor, ruleId, dto, correlationId);
  }

  @Post('pricing-rules/:ruleId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reject a proposed wholesale pricing rule (MAIN_ADMIN only)' })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  rejectPricingRule(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ruleId', new ParseUUIDPipe({ version: '4' })) ruleId: string,
    @Body() dto: RejectBusinessPricingRuleDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.rejectPricingRule(actor, ruleId, dto, correlationId);
  }

  @Patch('pricing-rules/:ruleId')
  @ApiOperation({
    summary:
      'Update a pending pricing rule or deactivate/adjust an approved rule (MAIN_ADMIN for approved)',
  })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  @ApiConflictResponse({ type: BusinessErrorEnvelopeDto })
  updatePricingRule(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ruleId', new ParseUUIDPipe({ version: '4' })) ruleId: string,
    @Body() dto: UpdateBusinessPricingRuleDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.updatePricingRule(actor, ruleId, dto, correlationId);
  }

  @Post(':businessId/pricing-assignment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Assign an approved wholesale pricing tier to a business (MAIN_ADMIN)' })
  @ApiForbiddenResponse({ type: BusinessErrorEnvelopeDto })
  assignPricingTier(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('businessId', new ParseUUIDPipe({ version: '4' })) businessId: string,
    @Body() dto: AssignBusinessPricingTierDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.assignPricingTierToBusiness(actor, businessId, dto, correlationId);
  }

  @Get('pricing-history')
  @ApiOperation({ summary: 'View immutable B2B wholesale pricing proposal & approval history' })
  getPricingHistory(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListBusinessPricingHistoryQueryDto,
  ) {
    return this.commerceService.getPricingHistory(actor, query);
  }

  @Patch(':businessId/controls')
  @ApiOperation({
    summary: 'Configure business commercial limits and category/postal restrictions',
  })
  updateBusinessControls(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('businessId', new ParseUUIDPipe({ version: '4' })) businessId: string,
    @Body() dto: UpdateBusinessControlsDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.onboardingService.updateBusinessControls(actor, businessId, dto, correlationId);
  }

  @Put('variant-controls/:variantId')
  @ApiOperation({ summary: 'Configure variant minimum/maximum B2B order quantities' })
  upsertVariantControls(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('variantId', new ParseUUIDPipe({ version: '4' })) variantId: string,
    @Body() dto: UpsertVariantCommercialControlDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.commerceService.upsertVariantCommercialControl(
      actor,
      variantId,
      dto,
      correlationId,
    );
  }

  @Put('categories/:code')
  @ApiOperation({ summary: 'Configure business classification category and required documents' })
  upsertCategoryConfig(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('code') code: string,
    @Body() dto: UpsertBusinessCategoryConfigDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.onboardingService.upsertCategoryConfig(actor, code, dto, correlationId);
  }

  @Patch('configuration')
  @ApiOperation({ summary: 'Update global B2B commerce configuration (MAIN_ADMIN only)' })
  updateCommerceConfiguration(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UpdateBusinessCommerceConfigurationDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.onboardingService.updateCommerceConfiguration(actor, dto, correlationId);
  }
}
