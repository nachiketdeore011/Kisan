import { Controller, Get, Param, ParseUUIDPipe, UseFilters, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiHeader,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../../common/auth/actor-context';
import { CurrentActor } from '../../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../../common/guards/actor-context.guard';
import { CustomerOrderRefundsResponseDto, RefundErrorEnvelopeDto } from './dto/refund.dto';
import { RefundExceptionFilter } from './refund-exception.filter';
import { RefundRateLimitGuard } from './refund-rate-limit.guard';
import { RefundService } from './refund.service';

@ApiTags('Customer Refunds')
@ApiBearerAuth('bearer')
@ApiSecurity('guest-order-token')
@UseFilters(RefundExceptionFilter)
@UseGuards(ActorContextGuard, RefundRateLimitGuard)
@Controller('orders')
export class RefundCustomerController {
  constructor(private readonly refundService: RefundService) {}

  @Get(':orderId/refunds')
  @ApiOperation({
    summary: 'Retrieve customer-safe refund statuses for an owned order',
    description:
      'Supports authenticated customers and verified guest orders. Returns 404 when the order does not exist or belongs to another customer.',
  })
  @ApiHeader({
    name: 'x-guest-order-token',
    required: false,
    description: 'Signed guest-order verification token when accessing a guest checkout order',
  })
  @ApiOkResponse({ type: CustomerOrderRefundsResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid order ID format (REFUND_QUERY_INVALID)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired customer or guest verification (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED, GUEST_ORDER_VERIFICATION_INVALID)',
    type: RefundErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Order not found or not accessible (REFUND_ORDER_NOT_FOUND)',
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
  getOrderRefunds(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ): Promise<CustomerOrderRefundsResponseDto> {
    return this.refundService.getCustomerOrderRefunds(actor, orderId);
  }
}
