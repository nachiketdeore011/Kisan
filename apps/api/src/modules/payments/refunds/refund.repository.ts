import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import {
  type Payment,
  type PaymentStatus,
  type Prisma,
  type Refund,
  type RefundAttempt,
  RefundAttemptStatus,
  RefundStatus,
  type RefundStatusHistory,
} from '../../../generated/prisma/client';

export type RefundWithDetails = Refund & {
  payment: Pick<
    Payment,
    | 'id'
    | 'paymentReference'
    | 'provider'
    | 'currency'
    | 'status'
    | 'capturedAmountPaise'
    | 'refundedAmountPaise'
    | 'reservedRefundPaise'
    | 'gatewayPaymentRef'
    | 'gatewayOrderRef'
  >;
  attempts: RefundAttempt[];
  statusHistory: RefundStatusHistory[];
};

const REFUND_DETAIL_INCLUDE = {
  payment: {
    select: {
      id: true,
      paymentReference: true,
      provider: true,
      currency: true,
      status: true,
      capturedAmountPaise: true,
      refundedAmountPaise: true,
      reservedRefundPaise: true,
      gatewayPaymentRef: true,
      gatewayOrderRef: true,
    },
  },
  attempts: {
    orderBy: { attemptNumber: 'asc' },
  },
  statusHistory: {
    orderBy: { recordedAt: 'asc' },
  },
} satisfies Prisma.RefundInclude;

@Injectable()
export class RefundRepository {
  constructor(private readonly prisma: PrismaService) {}

  runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  findOrderWithPayments(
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
        payments: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            paymentReference: true,
            provider: true,
            status: true,
            currency: true,
            expectedAmountPaise: true,
            capturedAmountPaise: true,
            refundedAmountPaise: true,
            reservedRefundPaise: true,
            gatewayPaymentRef: true,
            gatewayOrderRef: true,
          },
        },
      },
    });
  }

  async lockPaymentRowForUpdate(paymentId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "payments" WHERE "id" = ${paymentId}::uuid FOR UPDATE`;
  }

  async lockRefundRowForUpdate(refundId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "refunds" WHERE "id" = ${refundId}::uuid FOR UPDATE`;
  }

  findPaymentByIdForRefund(paymentId: string, tx: Prisma.TransactionClient) {
    return tx.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        paymentReference: true,
        orderId: true,
        provider: true,
        status: true,
        currency: true,
        expectedAmountPaise: true,
        capturedAmountPaise: true,
        refundedAmountPaise: true,
        reservedRefundPaise: true,
        gatewayPaymentRef: true,
        gatewayOrderRef: true,
      },
    });
  }

  findRefundWithDetailsById(
    refundId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<RefundWithDetails | null> {
    return client.refund.findUnique({
      where: { id: refundId },
      include: REFUND_DETAIL_INCLUDE,
    });
  }

  findRefundWithDetailsByIdempotencyKey(
    idempotencyKey: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<RefundWithDetails | null> {
    return client.refund.findUnique({
      where: { idempotencyKey },
      include: REFUND_DETAIL_INCLUDE,
    });
  }

  findDuplicateActiveRefund(
    paymentId: string,
    amountPaise: number,
    reason: string,
    tx: Prisma.TransactionClient,
  ): Promise<Pick<Refund, 'id'> | null> {
    return tx.refund.findFirst({
      where: {
        paymentId,
        amountPaise,
        reason,
        status: {
          in: [RefundStatus.PENDING_APPROVAL, RefundStatus.APPROVED, RefundStatus.PROCESSING],
        },
      },
      select: { id: true },
    });
  }

  reservePaymentBalance(
    paymentId: string,
    expectedReservedPaise: number,
    expectedRefundedPaise: number,
    deltaPaise: number,
    tx: Prisma.TransactionClient,
  ) {
    return tx.payment.updateMany({
      where: {
        id: paymentId,
        reservedRefundPaise: expectedReservedPaise,
        refundedAmountPaise: expectedRefundedPaise,
      },
      data: {
        reservedRefundPaise: {
          increment: deltaPaise,
        },
      },
    });
  }

  releaseReservedPaymentBalance(
    paymentId: string,
    deltaPaise: number,
    tx: Prisma.TransactionClient,
  ) {
    return tx.payment.updateMany({
      where: {
        id: paymentId,
        reservedRefundPaise: { gte: deltaPaise },
      },
      data: {
        reservedRefundPaise: {
          decrement: deltaPaise,
        },
      },
    });
  }

  settleReservedPaymentBalance(
    paymentId: string,
    deltaPaise: number,
    tx: Prisma.TransactionClient,
  ) {
    return tx.payment.updateMany({
      where: {
        id: paymentId,
        reservedRefundPaise: { gte: deltaPaise },
      },
      data: {
        reservedRefundPaise: {
          decrement: deltaPaise,
        },
      },
    });
  }

  approveRefundConditionally(
    refundId: string,
    actorUserId: string,
    approvalReason: string,
    tx: Prisma.TransactionClient,
  ) {
    const now = new Date();
    return tx.refund.updateMany({
      where: {
        id: refundId,
        status: RefundStatus.PENDING_APPROVAL,
      },
      data: {
        status: RefundStatus.APPROVED,
        approvedByUserId: actorUserId,
        approvalReason,
        approvedAt: now,
        nextRetryAt: now,
      },
    });
  }

  rejectRefundConditionally(
    refundId: string,
    actorUserId: string,
    rejectionReason: string,
    tx: Prisma.TransactionClient,
  ) {
    return tx.refund.updateMany({
      where: {
        id: refundId,
        status: RefundStatus.PENDING_APPROVAL,
      },
      data: {
        status: RefundStatus.REJECTED,
        rejectedByUserId: actorUserId,
        rejectionReason,
        rejectedAt: new Date(),
        nextRetryAt: null,
      },
    });
  }

  claimRefundForProcessing(refundId: string, staleLockBefore: Date, tx: Prisma.TransactionClient) {
    return tx.refund.updateMany({
      where: {
        id: refundId,
        OR: [
          {
            status: {
              in: [RefundStatus.APPROVED, RefundStatus.FAILED],
            },
          },
          {
            status: RefundStatus.PROCESSING,
            lockedAt: { lt: staleLockBefore },
          },
        ],
      },
      data: {
        status: RefundStatus.PROCESSING,
        lockedAt: new Date(),
      },
    });
  }

  updateAttempt(
    attemptId: string,
    expectedStatuses: RefundAttemptStatus[],
    data: Prisma.RefundAttemptUpdateManyMutationInput,
    tx: Prisma.TransactionClient,
  ) {
    return tx.refundAttempt.updateMany({
      where: {
        id: attemptId,
        attemptStatus: { in: expectedStatuses },
      },
      data,
    });
  }

  markRefundProcessed(refundId: string, providerRefundRef: string, tx: Prisma.TransactionClient) {
    return tx.refund.update({
      where: { id: refundId },
      data: {
        status: RefundStatus.PROCESSED,
        providerRefundRef,
        completedAt: new Date(),
        lockedAt: null,
        nextRetryAt: null,
        errorCode: null,
        safeFailureMessage: null,
      },
    });
  }

  markRefundPendingOrRetryable(
    refundId: string,
    data: {
      status: RefundStatus;
      retryCount: number;
      nextRetryAt: Date | null;
      errorCode: string | null;
      safeFailureMessage: string | null;
      providerRefundRef?: string | null;
    },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.refund.update({
      where: { id: refundId },
      data: {
        status: data.status,
        retryCount: data.retryCount,
        nextRetryAt: data.nextRetryAt,
        lockedAt: null,
        errorCode: data.errorCode,
        safeFailureMessage: data.safeFailureMessage,
        ...(data.providerRefundRef ? { providerRefundRef: data.providerRefundRef } : {}),
      },
    });
  }

  async listAdminRefunds(filters: {
    page: number;
    limit: number;
    status?: RefundStatus;
    orderId?: string;
    paymentId?: string;
    fromDate?: Date;
    toDate?: Date;
  }) {
    const where: Prisma.RefundWhereInput = {
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.orderId ? { orderId: filters.orderId } : {}),
      ...(filters.paymentId ? { paymentId: filters.paymentId } : {}),
      ...(filters.fromDate || filters.toDate
        ? {
            createdAt: {
              ...(filters.fromDate ? { gte: filters.fromDate } : {}),
              ...(filters.toDate ? { lte: filters.toDate } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.refund.findMany({
        where,
        include: REFUND_DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
      }),
      this.prisma.refund.count({ where }),
    ]);

    return { items, total };
  }

  listRefundsForOrder(orderId: string): Promise<Refund[]> {
    return this.prisma.refund.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
    });
  }

  findDueRefundsForRecovery(limit: number, staleLockBefore: Date, now: Date): Promise<Refund[]> {
    return this.prisma.refund.findMany({
      where: {
        OR: [
          {
            status: RefundStatus.APPROVED,
          },
          {
            status: RefundStatus.FAILED,
            nextRetryAt: { lte: now },
          },
          {
            status: RefundStatus.PROCESSING,
            lockedAt: { lt: staleLockBefore },
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  getPaymentStatusSnapshot(
    paymentId: string,
    tx: Prisma.TransactionClient,
  ): Promise<{
    id: string;
    status: PaymentStatus;
    capturedAmountPaise: number;
    refundedAmountPaise: number;
    reservedRefundPaise: number;
  } | null> {
    return tx.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        status: true,
        capturedAmountPaise: true,
        refundedAmountPaise: true,
        reservedRefundPaise: true,
      },
    });
  }
}
