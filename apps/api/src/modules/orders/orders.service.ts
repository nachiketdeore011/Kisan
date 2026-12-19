import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  CartStatus,
  OrderChannel,
  OrderStatus,
  OrderStatusActorType,
  ReservationStatus,
} from '../../generated/prisma/client';
import { InventoryStockService } from '../inventory/inventory-stock.service';
import { DomainNotificationEventsService } from '../notifications/domain-notification-events.service';
import { PromotionUsageService } from '../promotions/promotion-usage.service';
import { ORDER_ERROR_CODES } from './order-errors';
import { OrderLifecycleService } from './order-lifecycle.service';
import type {
  CancelOrderDto,
  OrderListQueryDto,
  UpdateAdminOrderStatusDto,
} from './dto/orders.dto';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lifecycle: OrderLifecycleService,
    private readonly inventoryStock: InventoryStockService,
    private readonly promotionUsageService: PromotionUsageService,
    @Optional() private readonly domainEvents?: DomainNotificationEventsService,
  ) {}

  private async getOrderConfig() {
    const cfg = await this.prisma.orderConfiguration.findUnique({
      where: { configKey: 'DEFAULT' },
    });
    return {
      dailyCancellationWindowHours: cfg?.dailyCancellationWindowHours ?? 6,
      allowCustomerCancellationBeforeDispatch: cfg?.allowCustomerCancellationBeforeDispatch ?? true,
    };
  }

  private async loadOwnedOrder(actor: AuthenticatedActor, orderId: string) {
    if (actor.kind === 'CUSTOMER') {
      const order = await this.prisma.customerOrder.findFirst({
        where: { id: orderId, customerId: actor.customerId },
        include: {
          items: true,
          addressSnapshot: true,
          fulfilment: true,
          payments: { orderBy: { createdAt: 'desc' }, take: 5 },
          statusHistory: {
            where: { isCustomerVisible: true },
            orderBy: { recordedAt: 'asc' },
          },
        },
      });
      if (!order) {
        throw new AppException(
          'Order not found',
          HttpStatus.NOT_FOUND,
          ORDER_ERROR_CODES.ORDER_NOT_FOUND,
        );
      }
      return order;
    }

    if (actor.kind === 'GUEST') {
      if (actor.orderId !== orderId) {
        throw new AppException(
          'Order not found',
          HttpStatus.NOT_FOUND,
          ORDER_ERROR_CODES.ORDER_NOT_FOUND,
        );
      }
      const order = await this.prisma.customerOrder.findUnique({
        where: { id: orderId },
        include: {
          items: true,
          addressSnapshot: true,
          fulfilment: true,
          payments: { orderBy: { createdAt: 'desc' }, take: 5 },
          statusHistory: {
            where: { isCustomerVisible: true },
            orderBy: { recordedAt: 'asc' },
          },
        },
      });
      if (!order) {
        throw new AppException(
          'Order not found',
          HttpStatus.NOT_FOUND,
          ORDER_ERROR_CODES.ORDER_NOT_FOUND,
        );
      }
      return order;
    }

    throw new AppException(
      'Use administrative order endpoints to inspect orders as staff',
      HttpStatus.FORBIDDEN,
      ORDER_ERROR_CODES.ORDER_PERMISSION_DENIED,
    );
  }

  async listCustomerOrders(actor: AuthenticatedActor, query: OrderListQueryDto) {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'Order history is available only to authenticated customers',
        HttpStatus.FORBIDDEN,
        ORDER_ERROR_CODES.ORDER_PERMISSION_DENIED,
      );
    }
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = {
      customerId: actor.customerId,
      ...(query.orderStatus ? { orderStatus: query.orderStatus } : {}),
      ...(query.orderType ? { orderType: query.orderType } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.customerOrder.findMany({
        where,
        include: {
          items: true,
          fulfilment: true,
          payments: {
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { id: true, status: true, paymentReference: true, capturedAmountPaise: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.customerOrder.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getCustomerOrder(actor: AuthenticatedActor, orderId: string) {
    return this.loadOwnedOrder(actor, orderId);
  }

  async getCustomerOrderTimeline(actor: AuthenticatedActor, orderId: string) {
    const order = await this.loadOwnedOrder(actor, orderId);
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      events: order.statusHistory,
    };
  }

  async getCustomerOrderPaymentStatus(actor: AuthenticatedActor, orderId: string) {
    const order = await this.loadOwnedOrder(actor, orderId);
    const latest = order.payments[0] ?? null;
    if (!latest) {
      return {
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderStatus: order.orderStatus,
        payment: null,
      };
    }
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      payment: {
        paymentId: latest.id,
        paymentReference: latest.paymentReference,
        status: latest.status,
        expectedAmountPaise: latest.expectedAmountPaise,
        capturedAmountPaise: latest.capturedAmountPaise,
        currency: latest.currency,
      },
    };
  }

  async cancelCustomerOrder(
    actor: AuthenticatedActor,
    orderId: string,
    dto: CancelOrderDto,
    correlationId?: string,
  ) {
    const order = await this.loadOwnedOrder(actor, orderId);
    const cfg = await this.getOrderConfig();

    const eligibility = this.lifecycle.isCustomerCancellable({
      orderStatus: order.orderStatus,
      orderCreatedAt: order.createdAt,
      cancellationWindowHours: cfg.dailyCancellationWindowHours,
      allowBeforeDispatch: cfg.allowCustomerCancellationBeforeDispatch,
    });
    if (!eligibility.allowed) {
      throw new AppException(
        eligibility.reason ?? 'Order cannot be cancelled',
        HttpStatus.CONFLICT,
        eligibility.code ?? ORDER_ERROR_CODES.ORDER_CANCELLATION_NOT_ALLOWED,
      );
    }

    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.customerOrder.update({
        where: { id: order.id },
        data: {
          orderStatus: OrderStatus.CANCELLED,
          cancelledAt: now,
          cancellationReason: dto.reason.trim(),
          cancelledByUserId: actor.kind === 'CUSTOMER' ? actor.userId : null,
          cancelledByActorType:
            actor.kind === 'GUEST' ? OrderStatusActorType.GUEST : OrderStatusActorType.CUSTOMER,
        },
      });

      await tx.orderStatusHistory.create({
        data: {
          orderId: order.id,
          previousStatus: order.orderStatus,
          newStatus: OrderStatus.CANCELLED,
          statusReason: dto.reason.trim(),
          actorType:
            actor.kind === 'GUEST' ? OrderStatusActorType.GUEST : OrderStatusActorType.CUSTOMER,
          actorUserId: actor.kind === 'CUSTOMER' ? actor.userId : null,
          isCustomerVisible: true,
        },
      });

      await this.inventoryStock.releaseOrderReservationsTx(
        tx,
        order.id,
        ReservationStatus.CANCELLED,
        `Customer cancelled order: ${dto.reason.trim()}`,
      );

      await this.promotionUsageService.releaseUsagesForOrder(
        order.id,
        `Order cancelled: ${dto.reason.trim()}`,
        OrderStatusActorType.CUSTOMER,
        actor.kind === 'CUSTOMER' ? actor.userId : null,
        correlationId,
        tx,
      );

      return updated;
    }).then((updated) => {
      if (this.domainEvents && updated.customerId) {
        void this.domainEvents.emitOrderStatusEvent({
          orderId: updated.id,
          orderNumber: updated.orderNumber,
          customerId: updated.customerId,
          status: OrderStatus.CANCELLED,
          reason: dto.reason.trim(),
          correlationId,
        });
      }
      return updated;
    });
  }

  async reorderIntoCart(actor: AuthenticatedActor, orderId: string) {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'Reorder is available only to authenticated customers',
        HttpStatus.FORBIDDEN,
        ORDER_ERROR_CODES.ORDER_PERMISSION_DENIED,
      );
    }
    const order = await this.loadOwnedOrder(actor, orderId);
    const variantIds = order.items
      .map((i) => i.productVariantId)
      .filter((id): id is string => Boolean(id));
    if (variantIds.length === 0) {
      throw new AppException(
        'No reorderable variants found in this order',
        HttpStatus.CONFLICT,
        ORDER_ERROR_CODES.ORDER_REORDER_EMPTY,
      );
    }

    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: variantIds }, isActive: true },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    return this.prisma.$transaction(async (tx) => {
      let cart = await tx.cart.findFirst({
        where: {
          customerId: actor.customerId,
          orderChannel: OrderChannel.B2C,
          status: CartStatus.ACTIVE,
        },
      });
      if (!cart) {
        cart = await tx.cart.create({
          data: {
            customerId: actor.customerId,
            orderChannel: OrderChannel.B2C,
            status: CartStatus.ACTIVE,
          },
        });
      }

      const added: string[] = [];
      const skipped: string[] = [];
      for (const item of order.items) {
        if (!item.productVariantId || !variantMap.has(item.productVariantId)) {
          skipped.push(item.skuSnapshot);
          continue;
        }
        const v = variantMap.get(item.productVariantId)!;
        await tx.cartItem.upsert({
          where: {
            cartId_productVariantId: {
              cartId: cart.id,
              productVariantId: v.id,
            },
          },
          update: { quantity: { increment: item.quantity }, quotedUnitPricePaise: v.sellingPricePaise },
          create: {
            cartId: cart.id,
            productVariantId: v.id,
            quantity: item.quantity,
            quotedUnitPricePaise: v.sellingPricePaise,
          },
        });
        added.push(v.sku);
      }

      return { cartId: cart.id, addedSkus: added, skippedSkus: skipped };
    });
  }

  // Admin operations
  private assertStaffOrderPermission(
    actor: AuthenticatedActor,
    permission: string,
  ): Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF' || !actor.permissions.includes(permission)) {
      throw new AppException(
        `Missing required permission: ${permission}`,
        HttpStatus.FORBIDDEN,
        ORDER_ERROR_CODES.ORDER_PERMISSION_DENIED,
      );
    }
    return actor;
  }

  async listAdminOrders(actor: AuthenticatedActor, query: OrderListQueryDto) {
    this.assertStaffOrderPermission(actor, 'orders.read');
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = {
      ...(query.orderStatus ? { orderStatus: query.orderStatus } : {}),
      ...(query.orderType ? { orderType: query.orderType } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.customerOrder.findMany({
        where,
        include: {
          items: true,
          addressSnapshot: true,
          fulfilment: true,
          payments: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.customerOrder.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getAdminOrderById(actor: AuthenticatedActor, orderId: string) {
    this.assertStaffOrderPermission(actor, 'orders.read');
    const order = await this.prisma.customerOrder.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        addressSnapshot: true,
        fulfilment: true,
        payments: { orderBy: { createdAt: 'desc' } },
        reservations: true,
        statusHistory: { orderBy: { recordedAt: 'asc' } },
      },
    });
    if (!order) {
      throw new AppException(
        'Order not found',
        HttpStatus.NOT_FOUND,
        ORDER_ERROR_CODES.ORDER_NOT_FOUND,
      );
    }
    return order;
  }

  async updateAdminOrderStatus(
    actor: AuthenticatedActor,
    orderId: string,
    dto: UpdateAdminOrderStatusDto,
  ) {
    const staff = this.assertStaffOrderPermission(actor, 'orders.manage');
    const order = await this.prisma.customerOrder.findUnique({ where: { id: orderId } });
    if (!order) {
      throw new AppException(
        'Order not found',
        HttpStatus.NOT_FOUND,
        ORDER_ERROR_CODES.ORDER_NOT_FOUND,
      );
    }

    this.lifecycle.assertTransition(order.orderStatus, dto.status);
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.customerOrder.update({
        where: { id: orderId },
        data: {
          orderStatus: dto.status,
          ...(dto.status === OrderStatus.CONFIRMED ? { confirmedAt: now } : {}),
          ...(dto.status === OrderStatus.COMPLETED ? { completedAt: now } : {}),
          ...(dto.status === OrderStatus.CANCELLED
            ? {
                cancelledAt: now,
                cancellationReason: dto.reason?.trim() || 'Cancelled by staff',
                cancelledByUserId: staff.userId,
                cancelledByActorType: OrderStatusActorType.STAFF,
              }
            : {}),
        },
      });
      await tx.orderStatusHistory.create({
        data: {
          orderId,
          previousStatus: order.orderStatus,
          newStatus: dto.status,
          statusReason: dto.reason?.trim() || null,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: staff.userId,
          isCustomerVisible: dto.isCustomerVisible ?? true,
        },
      });
      if (dto.status === OrderStatus.CANCELLED) {
        await this.inventoryStock.releaseOrderReservationsTx(
          tx,
          orderId,
          ReservationStatus.CANCELLED,
          dto.reason?.trim() || 'Order cancelled by staff',
        );
      }
      return updated;
    }).then((updated) => {
      if (this.domainEvents && (dto.isCustomerVisible ?? true) && updated.customerId) {
        void this.domainEvents.emitOrderStatusEvent({
          orderId: updated.id,
          orderNumber: updated.orderNumber,
          customerId: updated.customerId,
          status: updated.orderStatus,
          reason: dto.reason?.trim(),
        });
      }
      return updated;
    });
  }

  async cancelAdminOrder(actor: AuthenticatedActor, orderId: string, dto: CancelOrderDto) {
    return this.updateAdminOrderStatus(actor, orderId, {
      status: OrderStatus.CANCELLED,
      reason: dto.reason,
      isCustomerVisible: true,
    });
  }

  async getAdminOrderHistory(actor: AuthenticatedActor, orderId: string) {
    this.assertStaffOrderPermission(actor, 'orders.read');
    return this.prisma.orderStatusHistory.findMany({
      where: { orderId },
      orderBy: { recordedAt: 'asc' },
    });
  }
}
