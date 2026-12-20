import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  type CustomerOrder,
  OrderStatus,
  OrderStatusActorType,
  type Payment,
  type PaymentAttempt,
  PaymentAttemptStatus,
  type PaymentStatus,
  type PaymentStatusHistory,
  PromotionAuditEventType,
  PromotionUsageStatus,
  type Prisma,
} from '../../generated/prisma/client';

export type PaymentWithRelations = Payment & {
  order: Pick<
    CustomerOrder,
    | 'id'
    | 'orderNumber'
    | 'orderStatus'
    | 'customerId'
    | 'guestOtpVerificationStatus'
    | 'guestOtpVerificationRef'
  >;
  attempts: PaymentAttempt[];
  statusHistory: PaymentStatusHistory[];
};

const PAYMENT_DETAIL_INCLUDE = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      orderStatus: true,
      customerId: true,
      guestOtpVerificationStatus: true,
      guestOtpVerificationRef: true,
    },
  },
  attempts: {
    orderBy: { attemptNumber: 'asc' },
  },
  statusHistory: {
    orderBy: { recordedAt: 'asc' },
  },
} satisfies Prisma.PaymentInclude;

@Injectable()
export class PaymentRepository {
  constructor(private readonly prisma: PrismaService) {}

  runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  findOrderForPayment(
    orderId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.customerOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        orderNumber: true,
        customerId: true,
        guestOtpVerificationStatus: true,
        guestOtpVerificationRef: true,
        orderStatus: true,
        orderChannel: true,
        currency: true,
        totalPayablePaise: true,
        businessProfile: {
          select: {
            id: true,
            accountStatus: true,
            verificationStatus: true,
            requiresAdvancePayment: true,
          },
        },
      },
    });
  }

  async lockOrderRowForPayment(orderId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "customer_orders" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
  }

  findPaymentWithDetailsById(
    paymentId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PaymentWithRelations | null> {
    return client.payment.findUnique({
      where: { id: paymentId },
      include: PAYMENT_DETAIL_INCLUDE,
    });
  }

  findPaymentWithDetailsByIdempotencyKey(
    idempotencyKey: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PaymentWithRelations | null> {
    return client.payment.findUnique({
      where: { idempotencyKey },
      include: PAYMENT_DETAIL_INCLUDE,
    });
  }

  findLatestPaymentForOrder(
    orderId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PaymentWithRelations | null> {
    return client.payment.findFirst({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
      include: PAYMENT_DETAIL_INCLUDE,
    });
  }

  findBlockingPaymentByOrderId(
    orderId: string,
    blockingStatuses: PaymentStatus[],
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Pick<Payment, 'id' | 'status'> | null> {
    return client.payment.findFirst({
      where: {
        orderId,
        status: { in: blockingStatuses },
      },
      select: {
        id: true,
        status: true,
      },
    });
  }

  async lockPaymentRowForUpdate(paymentId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${paymentId}::uuid FOR UPDATE`;
  }

  findAttemptById(
    attemptId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PaymentAttempt | null> {
    return client.paymentAttempt.findUnique({
      where: { id: attemptId },
    });
  }

  listAttemptsByPaymentId(
    paymentId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PaymentAttempt[]> {
    return client.paymentAttempt.findMany({
      where: { paymentId },
      orderBy: { attemptNumber: 'asc' },
    });
  }

  updateAttempt(
    attemptId: string,
    expectedStatuses: PaymentAttemptStatus[],
    data: Prisma.PaymentAttemptUpdateManyMutationInput,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.paymentAttempt.updateMany({
      where: {
        id: attemptId,
        attemptStatus: { in: expectedStatuses },
      },
      data,
    });
  }

  setPaymentGatewayOrderRefIfAbsent(
    paymentId: string,
    gatewayOrderRef: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.payment.updateMany({
      where: {
        id: paymentId,
        gatewayOrderRef: null,
      },
      data: {
        gatewayOrderRef,
      },
    });
  }

  async confirmOrderFromVerifiedPayment(
    orderId: string,
    paymentReference: string,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    const updated = await tx.customerOrder.updateMany({
      where: {
        id: orderId,
        orderStatus: OrderStatus.PENDING_PAYMENT,
      },
      data: {
        orderStatus: OrderStatus.CONFIRMED,
        confirmedAt: new Date(),
      },
    });

    if (updated.count !== 1) {
      return false;
    }

    await tx.orderStatusHistory.create({
      data: {
        orderId,
        previousStatus: OrderStatus.PENDING_PAYMENT,
        newStatus: OrderStatus.CONFIRMED,
        statusReason: `Verified payment ${paymentReference} captured`,
        actorType: OrderStatusActorType.SYSTEM,
        isCustomerVisible: true,
      },
    });

    const reservedUsages = await tx.promotionUsage.findMany({
      where: { orderId, usageStatus: PromotionUsageStatus.RESERVED },
    });
    if (reservedUsages.length > 0) {
      const now = new Date();
      for (const usage of reservedUsages) {
        const res = await tx.promotionUsage.updateMany({
          where: { id: usage.id, usageStatus: PromotionUsageStatus.RESERVED },
          data: { usageStatus: PromotionUsageStatus.CONSUMED, consumedAt: now },
        });
        if (res.count === 1) {
          await tx.promotionUsageHistory.create({
            data: {
              usageId: usage.id,
              previousStatus: PromotionUsageStatus.RESERVED,
              newStatus: PromotionUsageStatus.CONSUMED,
              actorType: OrderStatusActorType.PAYMENT_GATEWAY,
              reason: `Payment ${paymentReference} captured; promotion usage consumed`,
            },
          });
          await tx.promotionAuditEvent.create({
            data: {
              campaignId: usage.campaignId,
              couponId: usage.couponId,
              usageId: usage.id,
              orderId,
              eventType: PromotionAuditEventType.USAGE_CONSUMED,
              actorType: OrderStatusActorType.PAYMENT_GATEWAY,
              reason: `Payment ${paymentReference} captured`,
            },
          });
        }
      }
    }

    return true;
  }
}
