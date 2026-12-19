import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  ACTOR_TOKEN_VERIFIER,
  type ActorTokenVerifier,
  type AuthenticatedActor,
} from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor, type RequestWithActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { PrismaService } from '../../database/prisma.service';
import { AccountStatus, UserType } from '../../generated/prisma/client';
import { OrderCheckoutService } from './order-checkout.service';
import { OrderExceptionFilter } from './order-exception.filter';
import { OrdersService } from './orders.service';
import {
  CancelOrderDto,
  CheckoutValidateDto,
  CreateCheckoutOrderDto,
  OrderListQueryDto,
} from './dto/orders.dto';

@ApiTags('Checkout & Customer Orders')
@UseFilters(OrderExceptionFilter)
@Controller()
export class OrdersCustomerController {
  constructor(
    private readonly checkoutService: OrderCheckoutService,
    private readonly ordersService: OrdersService,
    private readonly prisma: PrismaService,
    @Inject(ACTOR_TOKEN_VERIFIER) private readonly tokenVerifier: ActorTokenVerifier,
  ) {}

  private async resolveCheckoutIdentity(req: RequestWithActor) {
    const authHeader = req.header('authorization')?.trim();
    if (authHeader && /^Bearer\s+/i.test(authHeader)) {
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      const claims = await this.tokenVerifier.verifyToken(token, 'bearer');
      if (claims.kind === 'CUSTOMER') {
        const user = await this.prisma.user.findUnique({
          where: { id: claims.sub },
          include: { customerProfile: { select: { id: true } } },
        });
        if (
          user &&
          user.accountStatus === AccountStatus.ACTIVE &&
          user.userType === UserType.CUSTOMER &&
          user.customerProfile
        ) {
          return {
            actor: {
              kind: 'CUSTOMER' as const,
              userId: user.id,
              customerId: user.customerProfile.id,
            },
            guestCartToken: req.header('x-guest-cart-token')?.trim() || undefined,
          };
        }
      }
    }
    return {
      actor: undefined,
      guestCartToken: req.header('x-guest-cart-token')?.trim() || undefined,
    };
  }

  @Post('checkout/validate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate cart, stock, serviceability, and promotions before order creation' })
  async validateCheckout(@Req() req: RequestWithActor, @Body() dto: CheckoutValidateDto) {
    const identity = await this.resolveCheckoutIdentity(req);
    return this.checkoutService.validateCheckout(identity, dto);
  }

  @Post('checkout')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a B2C order with atomic FEFO stock and promotion reservation' })
  async checkout(
    @Req() req: RequestWithActor,
    @Body() dto: CreateCheckoutOrderDto,
    @CorrelationId() correlationId?: string,
  ) {
    const identity = await this.resolveCheckoutIdentity(req);
    return this.checkoutService.createOrderFromCart(identity, dto, correlationId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('orders')
  @ApiOperation({ summary: 'List authenticated customer orders' })
  listOrders(@CurrentActor() actor: AuthenticatedActor, @Query() query: OrderListQueryDto) {
    return this.ordersService.listCustomerOrders(actor, query);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('orders/:orderId')
  @ApiOperation({ summary: 'Retrieve customer or verified guest order details' })
  getOrder(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.ordersService.getCustomerOrder(actor, orderId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('orders/:orderId/timeline')
  @ApiOperation({ summary: 'Retrieve customer-visible status timeline for an order' })
  getTimeline(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.ordersService.getCustomerOrderTimeline(actor, orderId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Get('orders/:orderId/payment-status')
  @ApiOperation({ summary: 'Retrieve latest payment status for an owned order' })
  getPaymentStatus(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.ordersService.getCustomerOrderPaymentStatus(actor, orderId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('orders/:orderId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an eligible order within the configured window' })
  cancelOrder(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @Body() dto: CancelOrderDto,
    @CorrelationId() correlationId?: string,
  ) {
    return this.ordersService.cancelCustomerOrder(actor, orderId, dto, correlationId);
  }

  @UseGuards(ActorContextGuard)
  @ApiBearerAuth('bearer')
  @Post('orders/:orderId/reorder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Copy eligible items from a previous order into active B2C cart' })
  reorder(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.ordersService.reorderIntoCart(actor, orderId);
  }
}
