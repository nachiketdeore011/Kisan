import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import {
  AllowActorKinds,
  RequireStaffRoles,
} from '../../common/decorators/require-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { RoleCode } from '../../generated/prisma/client';
import { CreatePaymentAttemptDto } from './dto/create-payment-attempt.dto';
import { InitiatePaymentDto } from './dto/initiate-payment.dto';
import {
  CustomerPaymentAttemptDto,
  PaymentStatusResponseDto,
  PrivilegedPaymentDetailResponseDto,
} from './dto/payment-response.dto';
import { PaymentService } from './payment.service';

@ApiTags('Payments')
@ApiBearerAuth('bearer')
@UseGuards(ActorContextGuard)
@Controller('payments')
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Post()
  @AllowActorKinds('CUSTOMER', 'GUEST')
  @ApiOperation({
    summary: 'Initiate an idempotent payment for an eligible order',
    description:
      'Creates or replays a Payment record using the server-side order total in integer paise.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Client-generated idempotency key (1-128 safe characters)',
  })
  @ApiCreatedResponse({
    description: 'Payment initialized for the order',
    type: PaymentStatusResponseDto,
  })
  @ApiOkResponse({
    description: 'Idempotent replay returning existing payment',
    type: PaymentStatusResponseDto,
  })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Order ownership or guest verification failed' })
  @ApiNotFoundResponse({ description: 'Order not found' })
  @ApiConflictResponse({ description: 'Idempotency conflict or active/paid payment exists' })
  async initiatePayment(
    @CurrentActor() actor: AuthenticatedActor,
    @Headers('idempotency-key') idempotencyKey: string,
    @Body() dto: InitiatePaymentDto,
    @CorrelationId() correlationId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PaymentStatusResponseDto> {
    const result = await this.paymentService.initiatePayment(
      actor,
      idempotencyKey,
      dto,
      correlationId,
    );
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.payment;
  }

  @Get(':paymentId/status')
  @ApiOperation({
    summary: 'Retrieve customer-safe payment status',
  })
  @ApiOkResponse({ type: PaymentStatusResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Caller does not own this payment' })
  @ApiNotFoundResponse({ description: 'Payment not found' })
  getPaymentStatus(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('paymentId', new ParseUUIDPipe({ version: '4' })) paymentId: string,
  ): Promise<PaymentStatusResponseDto> {
    return this.paymentService.getPaymentStatus(actor, paymentId);
  }

  @Get('orders/:orderId')
  @ApiOperation({
    summary: 'Retrieve latest payment status for an order',
  })
  @ApiOkResponse({ type: PaymentStatusResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Caller does not own this order' })
  @ApiNotFoundResponse({ description: 'Order or payment not found' })
  getOrderPaymentStatus(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ): Promise<PaymentStatusResponseDto> {
    return this.paymentService.getOrderPaymentStatus(actor, orderId);
  }

  @Get(':paymentId')
  @AllowActorKinds('STAFF')
  @RequireStaffRoles(RoleCode.MAIN_ADMIN)
  @ApiOperation({
    summary: 'Retrieve privileged payment details (MAIN_ADMIN only)',
  })
  @ApiOkResponse({ type: PrivilegedPaymentDetailResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'MAIN_ADMIN financial privilege required' })
  @ApiNotFoundResponse({ description: 'Payment not found' })
  getPrivilegedPaymentDetails(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('paymentId', new ParseUUIDPipe({ version: '4' })) paymentId: string,
  ): Promise<PrivilegedPaymentDetailResponseDto> {
    return this.paymentService.getPrivilegedPaymentDetails(actor, paymentId);
  }

  @Post(':paymentId/attempts')
  @HttpCode(HttpStatus.CREATED)
  @AllowActorKinds('CUSTOMER', 'GUEST')
  @ApiOperation({
    summary: 'Create a new payment attempt for a CREATED or PENDING payment',
  })
  @ApiCreatedResponse({ type: CustomerPaymentAttemptDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Caller does not own this payment' })
  @ApiNotFoundResponse({ description: 'Payment not found' })
  @ApiConflictResponse({ description: 'Payment ineligible or active attempt already exists' })
  createAttempt(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('paymentId', new ParseUUIDPipe({ version: '4' })) paymentId: string,
    @Body() dto: CreatePaymentAttemptDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<CustomerPaymentAttemptDto> {
    return this.paymentService.createAttempt(actor, paymentId, dto, correlationId);
  }

  @Get(':paymentId/attempts')
  @ApiOperation({
    summary: 'List sanitized attempts for a payment',
  })
  @ApiOkResponse({ type: [CustomerPaymentAttemptDto] })
  getAttempts(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('paymentId', new ParseUUIDPipe({ version: '4' })) paymentId: string,
  ): Promise<CustomerPaymentAttemptDto[]> {
    return this.paymentService.getAttemptsForPayment(actor, paymentId);
  }
}
