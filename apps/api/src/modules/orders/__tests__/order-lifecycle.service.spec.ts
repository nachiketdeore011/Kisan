import { OrderStatus } from '../../../generated/prisma/client';
import { ORDER_ERROR_CODES } from '../order-errors';
import { OrderLifecycleService } from '../order-lifecycle.service';

describe('OrderLifecycleService', () => {
  const lifecycle = new OrderLifecycleService();

  it('permits valid order transitions and blocks invalid ones', () => {
    expect(lifecycle.canTransition(OrderStatus.PENDING_PAYMENT, OrderStatus.CONFIRMED)).toBe(true);
    expect(lifecycle.canTransition(OrderStatus.CONFIRMED, OrderStatus.PROCESSING)).toBe(true);
    expect(lifecycle.canTransition(OrderStatus.DELIVERED, OrderStatus.CANCELLED)).toBe(false);
    expect(() => lifecycle.assertTransition(OrderStatus.COMPLETED, OrderStatus.PROCESSING)).toThrow(
      /Invalid order status transition/,
    );
  });

  it('enforces the 6-hour cancellation window and blocks dispatched orders', () => {
    const now = new Date('2026-12-19T12:00:00.000Z');
    expect(
      lifecycle.isCustomerCancellable({
        orderStatus: OrderStatus.CONFIRMED,
        orderCreatedAt: new Date('2026-12-19T08:00:00.000Z'),
        cancellationWindowHours: 6,
        allowBeforeDispatch: true,
        now,
      }).allowed,
    ).toBe(true);

    const expired = lifecycle.isCustomerCancellable({
      orderStatus: OrderStatus.CONFIRMED,
      orderCreatedAt: new Date('2026-12-19T04:00:00.000Z'),
      cancellationWindowHours: 6,
      allowBeforeDispatch: true,
      now,
    });
    expect(expired.allowed).toBe(false);
    expect(expired.code).toBe(ORDER_ERROR_CODES.ORDER_CANCELLATION_WINDOW_EXPIRED);

    const dispatched = lifecycle.isCustomerCancellable({
      orderStatus: OrderStatus.DISPATCHED,
      orderCreatedAt: new Date('2026-12-19T11:30:00.000Z'),
      cancellationWindowHours: 6,
      allowBeforeDispatch: true,
      now,
    });
    expect(dispatched.allowed).toBe(false);
    expect(dispatched.code).toBe(ORDER_ERROR_CODES.ORDER_CANCELLATION_NOT_ALLOWED);
  });
});
