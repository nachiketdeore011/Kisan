import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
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
import { PromotionExceptionFilter } from './promotion-exception.filter';
import { PromotionService } from './promotion.service';
import {
  ApplyCouponToCartDto,
  B2cCheckoutDto,
  PromotionErrorEnvelopeDto,
  ValidateCouponDto,
} from './dto/promotion.dto';

@ApiTags('Customer Promotions, Coupons & Cart')
@UseFilters(PromotionExceptionFilter)
@Controller()
export class PromotionCustomerController {
  constructor(private readonly promotionService: PromotionService) {}

  @Get('promotions/active')
  @ApiOperation({ summary: 'List active, approved, customer-visible promotional offers' })
  @ApiOkResponse()
  listActivePromotions() {
    return this.promotionService.listActivePromotions();
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('promotions/validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate coupon eligibility and calculate server discount breakdown' })
  @ApiOkResponse()
  @ApiBadRequestResponse({ type: PromotionErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: PromotionErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: PromotionErrorEnvelopeDto })
  @ApiConflictResponse({ type: PromotionErrorEnvelopeDto })
  validateCoupon(@CurrentActor() actor: AuthenticatedActor, @Body() dto: ValidateCouponDto) {
    return this.promotionService.validateCoupon(actor, dto);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('cart/coupon/apply')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Apply an eligible coupon code to active cart' })
  @ApiOkResponse()
  @ApiBadRequestResponse({ type: PromotionErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: PromotionErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: PromotionErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: PromotionErrorEnvelopeDto })
  @ApiConflictResponse({ type: PromotionErrorEnvelopeDto })
  applyCouponToCart(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: ApplyCouponToCartDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.promotionService.applyCouponToCart(actor, dto, correlationId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Delete('cart/coupon')
  @ApiOperation({ summary: 'Remove applied coupon from active cart and recalculate offers' })
  @ApiOkResponse()
  @ApiUnauthorizedResponse({ type: PromotionErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: PromotionErrorEnvelopeDto })
  removeCouponFromCart(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('orderChannel') orderChannel: 'B2C' | 'B2B' | undefined,
    @Query('cartId') cartId: string | undefined,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.promotionService.removeCouponFromCart(actor, orderChannel, cartId, correlationId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('cart/promotions')
  @ApiOperation({
    summary: 'Retrieve live promotional breakdown and total savings for active cart',
  })
  @ApiOkResponse()
  @ApiUnauthorizedResponse({ type: PromotionErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: PromotionErrorEnvelopeDto })
  getCartPromotions(
    @CurrentActor() actor: AuthenticatedActor,
    @Query('orderChannel') orderChannel: 'B2C' | 'B2B' | undefined,
    @Query('cartId') cartId: string | undefined,
  ) {
    return this.promotionService.getCartPromotions(actor, orderChannel, cartId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('cart/checkout')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create B2C order from cart with promotion reservation & snapshots' })
  @ApiCreatedResponse()
  @ApiConflictResponse({ type: PromotionErrorEnvelopeDto })
  checkoutB2cCart(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: B2cCheckoutDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.promotionService.checkoutB2cCart(actor, dto, correlationId);
  }
}
