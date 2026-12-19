import {
  Body,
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
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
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
  AvailableSlotItemDto,
  CalculateDeliveryChargeDto,
  CheckServiceabilityDto,
  CreateOrderFulfilmentDto,
  CustomerFulfilmentResponseDto,
  CustomerRescheduleFulfilmentDto,
  DeliveryChargeResponseDto,
  FulfilmentErrorEnvelopeDto,
  IssueFulfilmentVerificationDto,
  ListAvailableSlotsQueryDto,
  ServiceabilityResponseDto,
} from './dto/fulfilment.dto';

@ApiTags('Fulfilment & Checkout Scheduling')
@ApiBearerAuth('bearer')
@ApiSecurity('guest-order-token')
@UseFilters(FulfilmentExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller()
export class FulfilmentCustomerController {
  constructor(private readonly fulfilmentService: FulfilmentService) {}

  @Post('fulfilment/serviceability')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check PIN code serviceability for HOME_DELIVERY or STORE_PICKUP' })
  @ApiOkResponse({ type: ServiceabilityResponseDto })
  @ApiBadRequestResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  checkServiceability(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CheckServiceabilityDto,
  ): Promise<ServiceabilityResponseDto> {
    return this.fulfilmentService.checkServiceability(actor, dto);
  }

  @Get('fulfilment/slots')
  @ApiOperation({ summary: 'List available delivery and pickup slots' })
  @ApiOkResponse({ type: [AvailableSlotItemDto] })
  @ApiBadRequestResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  listSlots(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListAvailableSlotsQueryDto,
  ): Promise<AvailableSlotItemDto[]> {
    return this.fulfilmentService.listAvailableSlots(actor, query);
  }

  @Post('fulfilment/delivery-charge')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Calculate server-authoritative delivery charge for an order' })
  @ApiOkResponse({ type: DeliveryChargeResponseDto })
  @ApiBadRequestResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  calculateDeliveryCharge(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CalculateDeliveryChargeDto,
  ): Promise<DeliveryChargeResponseDto> {
    return this.fulfilmentService.calculateDeliveryCharge(actor, dto);
  }

  @Post('orders/:orderId/fulfilment')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Schedule and create fulfilment for an eligible paid order' })
  @ApiHeader({
    name: 'x-guest-order-token',
    required: false,
    description: 'Signed guest-order token for verified guest orders',
  })
  @ApiCreatedResponse({ type: CustomerFulfilmentResponseDto })
  @ApiBadRequestResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  createOrderFulfilment(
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

  @Get('orders/:orderId/fulfilment')
  @ApiOperation({ summary: 'Retrieve customer-safe fulfilment details and status timeline' })
  @ApiOkResponse({ type: CustomerFulfilmentResponseDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  getOrderFulfilment(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
  ): Promise<CustomerFulfilmentResponseDto> {
    return this.fulfilmentService.getCustomerOrderFulfilment(actor, orderId);
  }

  @Post('orders/:orderId/fulfilment/reschedule')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reschedule customer order fulfilment to a new available slot' })
  @ApiOkResponse({ type: CustomerFulfilmentResponseDto })
  @ApiBadRequestResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  rescheduleOrderFulfilment(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
    @Body() dto: CustomerRescheduleFulfilmentDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<CustomerFulfilmentResponseDto> {
    return this.fulfilmentService.rescheduleCustomerFulfilment(actor, orderId, dto, correlationId);
  }

  @Post('orders/:orderId/fulfilment/verification-code')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Issue customer verification challenge (dispatches OTP safely or returns opaque QR pass)',
  })
  @ApiUnauthorizedResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: FulfilmentErrorEnvelopeDto })
  @ApiConflictResponse({ type: FulfilmentErrorEnvelopeDto })
  issueVerificationCode(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe()) orderId: string,
    @Body() dto: IssueFulfilmentVerificationDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.fulfilmentService.issueCustomerOrderVerification(
      actor,
      orderId,
      dto,
      correlationId,
    );
  }
}
