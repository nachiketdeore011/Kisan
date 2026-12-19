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
  Query,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedActor } from '../../../common/auth/actor-context';
import { CorrelationId } from '../../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../../common/guards/actor-context.guard';
import {
  AdminRefundListResponseDto,
  AdminRefundResponseDto,
  ApproveRefundDto,
  CreateRefundDto,
  ListRefundsQueryDto,
  RefundErrorEnvelopeDto,
  RejectRefundDto,
} from './dto/refund.dto';
import { RefundExceptionFilter } from './refund-exception.filter';
import { RefundRateLimitGuard } from './refund-rate-limit.guard';
import { RefundService } from './refund.service';

@ApiTags('Admin Refunds')
@ApiBearerAuth('bearer')
@UseFilters(RefundExceptionFilter)
@UseGuards(ActorContextGuard, RefundRateLimitGuard)
@Controller('admin')
export class RefundAdminController {
  constructor(private readonly refundService: RefundService) {}

  @Post('orders/:orderId/refunds')
  @ApiOperation({
    summary: 'Create an idempotent refund request for a captured order payment (refunds.create)',
    description:
      'Reserves refundable balance transactionally on the payment in PENDING_APPROVAL state pending MAIN_ADMIN approval.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique idempotency key (1-128 safe characters)',
  })
  @ApiCreatedResponse({ type: AdminRefundResponseDto })
  @ApiOkResponse({
    description: 'Idempotent replay returning original refund',
    type: AdminRefundResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Validation or idempotency header error (REFUND_REQUEST_INVALID, REFUND_AMOUNT_REQUIRED, REFUND_AMOUNT_INVALID, REFUND_CURRENCY_UNSUPPORTED, REFUND_REASON_REQUIRED, REFUND_REASON_INVALID, REFUND_NOTE_INVALID, REFUND_IDEMPOTENCY_KEY_REQUIRED, REFUND_IDEMPOTENCY_KEY_INVALID)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description: 'Insufficient permission (REFUND_PERMISSION_DENIED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Order or payment not found (REFUND_ORDER_NOT_FOUND, REFUND_PAYMENT_NOT_FOUND)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiConflictResponse({
    description:
      'Payment eligibility, balance, duplicate, or idempotency conflict (REFUND_PAYMENT_NOT_ELIGIBLE, REFUND_PAYMENT_ALREADY_FULLY_REFUNDED, REFUND_AMOUNT_EXCEEDS_CAPTURED_AMOUNT, REFUND_INSUFFICIENT_REMAINING_BALANCE, REFUND_BALANCE_CHANGED, REFUND_DUPLICATE_REQUEST, REFUND_IDEMPOTENCY_CONFLICT, REFUND_CONCURRENT_MODIFICATION)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiPayloadTooLargeResponse({
    description: 'Payload exceeds size limit (REFUND_REQUEST_TOO_LARGE)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnsupportedMediaTypeResponse({
    description: 'Unsupported content type (REFUND_CONTENT_TYPE_UNSUPPORTED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (RATE_LIMIT_EXCEEDED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'Unexpected internal error (INTERNAL_SERVER_ERROR)',
    type: RefundErrorEnvelopeDto,
  })
  async createRefund(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body() dto: CreateRefundDto,
    @CorrelationId() correlationId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminRefundResponseDto> {
    const result = await this.refundService.createRefundRequest(
      actor,
      orderId,
      idempotencyKey,
      dto,
      correlationId,
    );
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.refund;
  }

  @Post('refunds/:refundId/approve')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Approve a pending refund request (MAIN_ADMIN + refunds.approve)',
    description:
      'Revalidates balance inside a transaction, persists approval, and enqueues asynchronous provider refund processing.',
  })
  @ApiAcceptedResponse({ type: AdminRefundResponseDto })
  @ApiBadRequestResponse({
    description:
      'Invalid approval request or reason (REFUND_REQUEST_INVALID, REFUND_APPROVAL_REASON_REQUIRED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description:
      'Missing permission, MAIN_ADMIN role required, or self-approval blocked (REFUND_PERMISSION_DENIED, REFUND_MAIN_ADMIN_REQUIRED, REFUND_SELF_APPROVAL_NOT_ALLOWED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Refund not found (REFUND_NOT_FOUND)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiConflictResponse({
    description:
      'Lifecycle, balance, or concurrency conflict (REFUND_NOT_PENDING_APPROVAL, REFUND_ALREADY_APPROVED, REFUND_ALREADY_REJECTED, REFUND_ALREADY_PROCESSED, REFUND_PROCESSING_IN_PROGRESS, REFUND_APPROVAL_CONFLICT, REFUND_APPROVAL_DUPLICATE, REFUND_BALANCE_CHANGED, REFUND_INSUFFICIENT_REMAINING_BALANCE, REFUND_CONCURRENT_MODIFICATION)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiPayloadTooLargeResponse({
    description: 'Payload exceeds size limit (REFUND_REQUEST_TOO_LARGE)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnsupportedMediaTypeResponse({
    description: 'Unsupported content type (REFUND_CONTENT_TYPE_UNSUPPORTED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (RATE_LIMIT_EXCEEDED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'Unexpected internal error (INTERNAL_SERVER_ERROR)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiServiceUnavailableResponse({
    description:
      'Durable persistence or processing unavailable (REFUND_PROCESSING_UNAVAILABLE, SERVICE_TEMPORARILY_UNAVAILABLE)',
    type: RefundErrorEnvelopeDto,
  })
  approveRefund(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('refundId', new ParseUUIDPipe({ version: '4' })) refundId: string,
    @Body() dto: ApproveRefundDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<AdminRefundResponseDto> {
    return this.refundService.approveRefund(actor, refundId, dto, correlationId);
  }

  @Post('refunds/:refundId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject a pending refund request (MAIN_ADMIN + refunds.approve)',
    description:
      'Records mandatory rejection reason and releases reserved refundable balance transactionally.',
  })
  @ApiOkResponse({ type: AdminRefundResponseDto })
  @ApiBadRequestResponse({
    description:
      'Invalid rejection request or reason (REFUND_REQUEST_INVALID, REFUND_REJECTION_REASON_REQUIRED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description:
      'Missing permission or MAIN_ADMIN role required (REFUND_PERMISSION_DENIED, REFUND_MAIN_ADMIN_REQUIRED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Refund not found (REFUND_NOT_FOUND)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiConflictResponse({
    description:
      'Lifecycle or concurrency conflict (REFUND_NOT_PENDING_APPROVAL, REFUND_ALREADY_REJECTED, REFUND_ALREADY_APPROVED, REFUND_REJECTION_CONFLICT, REFUND_CONCURRENT_MODIFICATION)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiPayloadTooLargeResponse({
    description: 'Payload exceeds size limit (REFUND_REQUEST_TOO_LARGE)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnsupportedMediaTypeResponse({
    description: 'Unsupported content type (REFUND_CONTENT_TYPE_UNSUPPORTED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (RATE_LIMIT_EXCEEDED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'Unexpected internal error (INTERNAL_SERVER_ERROR)',
    type: RefundErrorEnvelopeDto,
  })
  rejectRefund(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('refundId', new ParseUUIDPipe({ version: '4' })) refundId: string,
    @Body() dto: RejectRefundDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<AdminRefundResponseDto> {
    return this.refundService.rejectRefund(actor, refundId, dto, correlationId);
  }

  @Get('refunds/:refundId')
  @ApiOperation({
    summary: 'Retrieve sanitized administrative refund details (refunds.read)',
  })
  @ApiOkResponse({ type: AdminRefundResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid refund ID format (REFUND_QUERY_INVALID)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description: 'Insufficient permission (REFUND_PERMISSION_DENIED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Refund not found (REFUND_NOT_FOUND)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (RATE_LIMIT_EXCEEDED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'Unexpected internal error (INTERNAL_SERVER_ERROR)',
    type: RefundErrorEnvelopeDto,
  })
  getRefundById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('refundId', new ParseUUIDPipe({ version: '4' })) refundId: string,
  ): Promise<AdminRefundResponseDto> {
    return this.refundService.getAdminRefundById(actor, refundId);
  }

  @Get('refunds')
  @ApiOperation({
    summary: 'List administrative refund requests with pagination and filters (refunds.read)',
  })
  @ApiOkResponse({ type: AdminRefundListResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid query parameters or date range (REFUND_QUERY_INVALID)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description: 'Insufficient permission (REFUND_PERMISSION_DENIED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Rate limit exceeded (RATE_LIMIT_EXCEEDED)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'Unexpected internal error (INTERNAL_SERVER_ERROR)',
    type: RefundErrorEnvelopeDto,
  })
  listRefunds(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListRefundsQueryDto,
  ): Promise<AdminRefundListResponseDto> {
    return this.refundService.listAdminRefunds(actor, query);
  }
}
