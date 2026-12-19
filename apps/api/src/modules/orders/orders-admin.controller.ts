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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { OrderExceptionFilter } from './order-exception.filter';
import { OrdersService } from './orders.service';
import { CancelOrderDto, OrderListQueryDto, UpdateAdminOrderStatusDto } from './dto/orders.dto';

@ApiTags('Admin Order Management')
@ApiBearerAuth('bearer')
@UseFilters(OrderExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/orders')
export class OrdersAdminController {
  constructor(private readonly ordersService: OrdersService) {}

  @Get()
  @ApiOperation({ summary: 'List orders for administrative operations' })
  listOrders(@CurrentActor() actor: AuthenticatedActor, @Query() query: OrderListQueryDto) {
    return this.ordersService.listAdminOrders(actor, query);
  }

  @Get(':orderId')
  @ApiOperation({ summary: 'Get complete administrative order details' })
  getOrder(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.ordersService.getAdminOrderById(actor, orderId);
  }

  @Patch(':orderId/status')
  @ApiOperation({ summary: 'Transition order status using centralized lifecycle rules' })
  updateStatus(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @Body() dto: UpdateAdminOrderStatusDto,
  ) {
    return this.ordersService.updateAdminOrderStatus(actor, orderId, dto);
  }

  @Post(':orderId/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an order and release active inventory reservations' })
  cancelOrder(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @Body() dto: CancelOrderDto,
  ) {
    return this.ordersService.cancelAdminOrder(actor, orderId, dto);
  }

  @Get(':orderId/history')
  @ApiOperation({ summary: 'Retrieve full order status history (including internal entries)' })
  getHistory(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ) {
    return this.ordersService.getAdminOrderHistory(actor, orderId);
  }
}
