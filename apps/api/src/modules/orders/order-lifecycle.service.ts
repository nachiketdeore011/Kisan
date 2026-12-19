import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import { OrderStatus } from '../../generated/prisma/client';
import { ORDER_ERROR_CODES } from './order-errors';

const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.PENDING_PAYMENT]: [
    OrderStatus.CONFIRMED,
    OrderStatus.CANCELLED,
    OrderStatus.FAILED,
  ],
  [OrderStatus.CONFIRMED]: [OrderStatus.PROCESSING, OrderStatus.CANCELLED],
  [OrderStatus.PROCESSING]: [
    OrderStatus.PACKED,
    OrderStatus.READY_FOR_PICKUP,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.PACKED]: [
    OrderStatus.READY_FOR_PICKUP,
    OrderStatus.DISPATCHED,
    OrderStatus.CANCELLED,
  ],
  [OrderStatus.READY_FOR_PICKUP]: [OrderStatus.DELIVERED, OrderStatus.COMPLETED],
  [OrderStatus.DISPATCHED]: [OrderStatus.DELIVERED, OrderStatus.FAILED],
  [OrderStatus.DELIVERED]: [OrderStatus.COMPLETED],
  [OrderStatus.COMPLETED]: [],
  [OrderStatus.CANCELLED]: [],
  [OrderStatus.FAILED]: [],
};

const CUSTOMER_CANCELLABLE_STATUSES = new Set<OrderStatus>([
  OrderStatus.PENDING_PAYMENT,
  OrderStatus.CONFIRMED,
  OrderStatus.PROCESSING,
]);

@Injectable()
export class OrderLifecycleService {
  canTransition(from: OrderStatus, to: OrderStatus): boolean {
    if (from === to) {
      return true;
    }
    return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
  }

  assertTransition(from: OrderStatus, to: OrderStatus): void {
    if (!this.canTransition(from, to)) {
      throw new AppException(
        `Invalid order status transition from ${from} to ${to}`,
        HttpStatus.CONFLICT,
        ORDER_ERROR_CODES.ORDER_INVALID_STATUS_TRANSITION,
      );
    }
  }

  isCustomerCancellable(params: {
    orderStatus: OrderStatus;
    orderCreatedAt: Date;
    cancellationWindowHours: number;
    allowBeforeDispatch: boolean;
    now?: Date;
  }): { allowed: boolean; code?: string; reason?: string } {
    if (params.orderStatus === OrderStatus.CANCELLED) {
      return {
        allowed: false,
        code: ORDER_ERROR_CODES.ORDER_ALREADY_CANCELLED,
        reason: 'This order has already been cancelled',
      };
    }

    if (!params.allowBeforeDispatch || !CUSTOMER_CANCELLABLE_STATUSES.has(params.orderStatus)) {
      return {
        allowed: false,
        code: ORDER_ERROR_CODES.ORDER_CANCELLATION_NOT_ALLOWED,
        reason: `Order cannot be cancelled in status ${params.orderStatus}`,
      };
    }

    if (params.cancellationWindowHours > 0) {
      const now = params.now ?? new Date();
      const deadlineMs =
        params.orderCreatedAt.getTime() + params.cancellationWindowHours * 60 * 60 * 1000;
      if (now.getTime() > deadlineMs) {
        return {
          allowed: false,
          code: ORDER_ERROR_CODES.ORDER_CANCELLATION_WINDOW_EXPIRED,
          reason: `The ${params.cancellationWindowHours}-hour cancellation window has expired`,
        };
      }
    }

    return { allowed: true };
  }
}
