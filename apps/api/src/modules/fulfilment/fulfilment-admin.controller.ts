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
import { FulfilmentExceptionFilter } from './fulfilment-exception.filter';
import { FulfilmentService } from './fulfilment.service';
import {
  AdminFulfilmentDetailDto,
  AdminFulfilmentListResponseDto,
  AssignDeliveryStaffDto,
  CreateDeliveryAgentDto,
  CreateDeliveryPricingRuleDto,
  CreateDeliverySlotDto,
  CreateOrderFulfilmentDto,
  CreateServiceabilityRuleDto,
  CustomerFulfilmentResponseDto,
  FulfilmentErrorEnvelopeDto,
  IssueFulfilmentVerificationDto,
  ListAdminFulfilmentsQueryDto,
  RecordDeliveryFailureDto,
  UpdateAdminFulfilmentDto,
  UpdateDeliveryAgentDto,
  UpdateDeliveryPricingRuleDto,
  UpdateDeliverySlotDto,
  UpdateServiceabilityRuleDto,
  UpdateSundayPreorderConfigDto,
  VerifyFulfilmentDto,
} from './dto/fulfilment.dto';

@ApiTags('Admin Fulfilment & Operations')
@ApiBearerAuth('bearer')
@UseFilters(FulfilmentExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin')
export class FulfilmentAdminController {
  constructor(private readonly fulfilmentService: FulfilmentService) {}

  @Get('fulfilments')
  @ApiOperation({ summary: 'List fulfilments with filtering and pagination (fulfilment.read)' })
  @ApiOkResponse({ type: AdminFulfilmentListResponseDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  listFulfilments(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListAdminFulfilmentsQueryDto,
  ): Promise<AdminFulfilmentListResponseDto> {
    return this.fulfilmentService.listAdminFulfilments(actor, query);
  }

  @Get('fulfilments/:fulfilmentId')
  @ApiOperation({ summary: 'Get fulfilment details (fulfilment.read)' })
  @ApiOkResponse({ type: AdminFulfilmentDetailDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  getFulfilment(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('fulfilmentId', new ParseUUIDPipe()) fulfilmentId: string,
  ): Promise<AdminFulfilmentDetailDto> {
    return this.fulfilmentService.getAdminFulfilmentById(actor, fulfilmentId);
  }

  @Patch('fulfilments/:fulfilmentId')
  @ApiOperation({
    summary:
      'Update warehouse preparation status, slot, warehouse, or pricing adjustment (fulfilment.manage)',
  })
  @ApiOkResponse({ type: AdminFulfilmentDetailDto })
  @ApiBadRequestResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  updateFulfilment(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('fulfilmentId', new ParseUUIDPipe()) fulfilmentId: string,
    @Body() dto: UpdateAdminFulfilmentDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<AdminFulfilmentDetailDto> {
    return this.fulfilmentService.updateAdminFulfilment(actor, fulfilmentId, dto, correlationId);
  }

  @Post('fulfilments/orders/:orderId/schedule')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Schedule order fulfilment administratively including MAIN_ADMIN Sunday cutoff override',
  })
  @ApiCreatedResponse({ type: CustomerFulfilmentResponseDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  adminScheduleOrder(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
    @Body() dto: CreateOrderFulfilmentDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<CustomerFulfilmentResponseDto> {
    return this.fulfilmentService.createOrScheduleOrderFulfilment(
      actor,
      orderId,
      dto,
      correlationId,
    );
  }

  @Post('fulfilments/:fulfilmentId/assign')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Assign or automatically dispatch a delivery agent (fulfilment.assign)',
  })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  assignAgent(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('fulfilmentId', new ParseUUIDPipe()) fulfilmentId: string,
    @Body() dto: AssignDeliveryStaffDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.assignDeliveryStaff(actor, fulfilmentId, dto, correlationId);
  }

  @Post('fulfilments/:fulfilmentId/failure')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record a failed delivery attempt (fulfilment.manage)' })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  recordFailure(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('fulfilmentId', new ParseUUIDPipe()) fulfilmentId: string,
    @Body() dto: RecordDeliveryFailureDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.recordDeliveryFailure(actor, fulfilmentId, dto, correlationId);
  }

  @Post('fulfilments/:fulfilmentId/verification')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Issue or rotate OTP/QR verification challenge (never exposes OTP)' })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  issueVerification(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('fulfilmentId', new ParseUUIDPipe()) fulfilmentId: string,
    @Body() dto: IssueFulfilmentVerificationDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.issueVerificationForFulfilment(
      actor,
      fulfilmentId,
      dto,
      correlationId,
    );
  }

  @Post('fulfilments/:fulfilmentId/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify OTP or QR token to complete delivery or pickup (fulfilment.verify)',
  })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  verifyCompletion(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('fulfilmentId', new ParseUUIDPipe()) fulfilmentId: string,
    @Body() dto: VerifyFulfilmentDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.verifyFulfilmentCompletion(
      actor,
      fulfilmentId,
      dto,
      correlationId,
    );
  }

  // =========================================================================
  // Configuration Endpoints (Section 25)
  // =========================================================================

  @Post('fulfilment/serviceability')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create serviceability rule (fulfilment.configuration.manage)' })
  createServiceability(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateServiceabilityRuleDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.createServiceabilityRule(actor, dto, correlationId);
  }

  @Patch('fulfilment/serviceability/:ruleId')
  @ApiOperation({ summary: 'Update serviceability rule (fulfilment.configuration.manage)' })
  updateServiceability(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() dto: UpdateServiceabilityRuleDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.updateServiceabilityRule(actor, ruleId, dto, correlationId);
  }

  @Post('fulfilment/slots')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create delivery or pickup slot (fulfilment.configuration.manage)' })
  createSlot(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateDeliverySlotDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.createDeliverySlot(actor, dto, correlationId);
  }

  @Patch('fulfilment/slots/:slotId')
  @ApiOperation({ summary: 'Update delivery or pickup slot (fulfilment.configuration.manage)' })
  updateSlot(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('slotId', new ParseUUIDPipe()) slotId: string,
    @Body() dto: UpdateDeliverySlotDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.updateDeliverySlot(actor, slotId, dto, correlationId);
  }

  @Post('fulfilment/pricing-rules')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create delivery pricing rule (MAIN_ADMIN + fulfilment.pricing.manage)',
  })
  createPricingRule(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateDeliveryPricingRuleDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.createPricingRule(actor, dto, correlationId);
  }

  @Patch('fulfilment/pricing-rules/:ruleId')
  @ApiOperation({
    summary: 'Update delivery pricing rule (MAIN_ADMIN + fulfilment.pricing.manage)',
  })
  updatePricingRule(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ruleId', new ParseUUIDPipe()) ruleId: string,
    @Body() dto: UpdateDeliveryPricingRuleDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.updatePricingRule(actor, ruleId, dto, correlationId);
  }

  @Post('fulfilment/agents')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register delivery agent (fulfilment.agents.manage)' })
  createAgent(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateDeliveryAgentDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.createDeliveryAgent(actor, dto, correlationId);
  }

  @Patch('fulfilment/agents/:agentId')
  @ApiOperation({ summary: 'Update delivery agent (fulfilment.agents.manage)' })
  updateAgent(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('agentId', new ParseUUIDPipe()) agentId: string,
    @Body() dto: UpdateDeliveryAgentDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.updateDeliveryAgent(actor, agentId, dto, correlationId);
  }

  @Get('fulfilment/sunday-preorder/config')
  @ApiOperation({ summary: 'Get Sunday preorder and operational fulfilment configuration' })
  getSundayPreorderConfig(@CurrentActor() actor: AuthenticatedActor) {
    return this.fulfilmentService.getSundayPreorderConfig(actor);
  }

  @Patch('fulfilment/sunday-preorder/config')
  @ApiOperation({
    summary: 'Update Sunday preorder cutoff and operational configuration (MAIN_ADMIN only)',
  })
  updateSundayPreorderConfig(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UpdateSundayPreorderConfigDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.updateSundayPreorderConfig(actor, dto, correlationId);
  }
}
