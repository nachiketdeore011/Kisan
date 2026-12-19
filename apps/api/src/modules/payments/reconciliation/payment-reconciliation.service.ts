import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/app.config';
import { AppException } from '../../../common/exceptions/app.exception';
import { PrismaService } from '../../../database/prisma.service';
import {
  type PaymentProvider,
  PaymentReconciliationReviewStatus,
  PaymentReconciliationStatus,
  PaymentStatus,
  RefundStatus,
} from '../../../generated/prisma/client';
import { PaymentGatewayRegistry } from '../gateway/payment-gateway.registry';
import type { NormalizedGatewayStatus } from '../gateway/payment-gateway.interface';

export interface ReconciliationRunSummary {
  checkedPayments: number;
  checkedRefunds: number;
  matched: number;
  discrepancies: number;
  records: Array<{
    id: string;
    recordType: string;
    paymentId: string | null;
    refundId: string | null;
    discrepancyStatus: PaymentReconciliationStatus;
    reviewStatus: PaymentReconciliationReviewStatus;
    discrepancyNote: string | null;
  }>;
}

const INTERNAL_SUCCESS_STATUSES = new Set<string>([
  PaymentStatus.CAPTURED,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
]);

function isStatusConsistent(
  internalStatus: PaymentStatus,
  providerStatus: NormalizedGatewayStatus,
): boolean {
  if (providerStatus === 'SUCCESS') {
    return INTERNAL_SUCCESS_STATUSES.has(internalStatus);
  }
  if (providerStatus === 'FAILED') {
    return internalStatus === PaymentStatus.FAILED;
  }
  if (providerStatus === 'CANCELLED') {
    return internalStatus === PaymentStatus.CANCELLED;
  }
  if (providerStatus === 'EXPIRED') {
    return internalStatus === PaymentStatus.EXPIRED;
  }
  if (providerStatus === 'PENDING' || providerStatus === 'CREATED') {
    return (
      internalStatus === PaymentStatus.CREATED ||
      internalStatus === PaymentStatus.PENDING ||
      internalStatus === PaymentStatus.AUTHORIZED
    );
  }
  return false;
}

@Injectable()
export class PaymentReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gatewayRegistry: PaymentGatewayRegistry,
    private readonly configService: ConfigService,
  ) {}

  private getTolerancePaise(): number {
    return this.configService.get<AppConfig>('app')?.reconciliationTolerancePaise ?? 0;
  }

  async reconcilePaymentById(paymentId: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { attempts: { orderBy: { attemptNumber: 'desc' }, take: 1 } },
    });

    if (!payment) {
      throw new AppException('Payment not found', HttpStatus.NOT_FOUND, 'PAYMENT_NOT_FOUND');
    }

    const gateway = this.gatewayRegistry.getProvider(payment.provider);
    const providerTransactionRef =
      payment.gatewayPaymentRef ?? payment.attempts[0]?.providerPaymentRef ?? null;
    const providerOrderRef =
      payment.gatewayOrderRef ?? payment.attempts[0]?.providerOrderRef ?? null;

    // Detect duplicate internal records referencing the same provider transaction ref.
    let duplicateCount = 0;
    if (providerTransactionRef) {
      duplicateCount = await this.prisma.payment.count({
        where: {
          provider: payment.provider,
          gatewayPaymentRef: providerTransactionRef,
          id: { not: payment.id },
        },
      });
    }

    let discrepancyStatus: PaymentReconciliationStatus = PaymentReconciliationStatus.MATCHED;
    let discrepancyNote: string | null = null;
    let providerStatus: string | null = null;
    let providerAmountPaise: number | null = null;
    let providerCurrency: string | null = null;

    try {
      const fetched = await gateway.fetchPayment({
        internalPaymentId: payment.id,
        paymentAttemptId: payment.attempts[0]?.id ?? payment.id,
        providerOrderRef,
        providerTransactionRef,
      });

      providerStatus = fetched.normalizedStatus;
      providerAmountPaise = fetched.amountPaise;
      providerCurrency = fetched.currency;

      if (duplicateCount > 0) {
        discrepancyStatus = PaymentReconciliationStatus.DUPLICATE_PROVIDER_REF;
        discrepancyNote = `Provider reference ${providerTransactionRef} is linked to ${duplicateCount + 1} internal payments`;
      } else if (!fetched.providerTransactionRef && !fetched.providerOrderRef) {
        discrepancyStatus = PaymentReconciliationStatus.MISSING_PROVIDER_RECORD;
        discrepancyNote = 'Provider returned no matching transaction or order reference';
      } else if (fetched.currency && fetched.currency.toUpperCase() !== payment.currency.toUpperCase()) {
        discrepancyStatus = PaymentReconciliationStatus.CURRENCY_MISMATCH;
        discrepancyNote = `Currency mismatch: internal=${payment.currency}, provider=${fetched.currency}`;
      } else if (
        fetched.amountPaise !== null &&
        Math.abs(fetched.amountPaise - payment.expectedAmountPaise) > this.getTolerancePaise()
      ) {
        discrepancyStatus = PaymentReconciliationStatus.AMOUNT_MISMATCH;
        discrepancyNote = `Amount mismatch: internal=${payment.expectedAmountPaise}p, provider=${fetched.amountPaise}p`;
      } else if (!isStatusConsistent(payment.status, fetched.normalizedStatus)) {
        discrepancyStatus = PaymentReconciliationStatus.STATUS_MISMATCH;
        discrepancyNote = `Status mismatch: internal=${payment.status}, provider=${fetched.normalizedStatus}`;
      }
    } catch {
      discrepancyStatus = PaymentReconciliationStatus.PROVIDER_ERROR;
      discrepancyNote = 'Unable to retrieve payment status from provider for reconciliation';
    }

    const reviewStatus =
      discrepancyStatus === PaymentReconciliationStatus.MATCHED
        ? PaymentReconciliationReviewStatus.NOT_REQUIRED
        : PaymentReconciliationReviewStatus.PENDING_REVIEW;

    // Never auto-mutate internal Payment or CustomerOrder records during reconciliation.
    return this.prisma.paymentReconciliationRecord.create({
      data: {
        paymentId: payment.id,
        orderId: payment.orderId,
        provider: payment.provider,
        providerOrderRef,
        providerTransactionRef,
        recordType: 'PAYMENT',
        internalStatus: payment.status,
        providerStatus,
        internalAmountPaise: payment.expectedAmountPaise,
        providerAmountPaise,
        internalCurrency: payment.currency,
        providerCurrency,
        discrepancyStatus,
        reviewStatus,
        discrepancyNote,
      },
    });
  }

  async reconcileRefundById(refundId: string) {
    const refund = await this.prisma.refund.findUnique({
      where: { id: refundId },
      include: { payment: true },
    });

    if (!refund) {
      throw new AppException('Refund not found', HttpStatus.NOT_FOUND, 'REFUND_NOT_FOUND');
    }

    const gateway = this.gatewayRegistry.getProvider(refund.payment.provider);
    let discrepancyStatus: PaymentReconciliationStatus = PaymentReconciliationStatus.MATCHED;
    let discrepancyNote: string | null = null;
    let providerStatus: string | null = null;
    let providerAmountPaise: number | null = null;
    let providerCurrency: string | null = null;

    if (!gateway.fetchRefund || !refund.providerRefundRef) {
      discrepancyStatus = refund.providerRefundRef
        ? PaymentReconciliationStatus.DELAYED_REFUND
        : PaymentReconciliationStatus.MISSING_PROVIDER_RECORD;
      discrepancyNote = refund.providerRefundRef
        ? 'Provider adapter does not support direct refund polling; verify via provider dashboard/webhook'
        : 'Refund has no recorded provider refund reference';
    } else {
      try {
        const fetched = await gateway.fetchRefund({
          internalRefundId: refund.id,
          originalProviderOrderRef: refund.payment.gatewayOrderRef,
          originalProviderTransactionRef: refund.payment.gatewayPaymentRef,
          providerRefundRef: refund.providerRefundRef,
        });
        providerStatus = fetched.normalizedStatus;
        providerAmountPaise = fetched.amountPaise;
        providerCurrency = fetched.currency;

        if (
          fetched.currency &&
          fetched.currency.toUpperCase() !== refund.currency.toUpperCase()
        ) {
          discrepancyStatus = PaymentReconciliationStatus.CURRENCY_MISMATCH;
          discrepancyNote = `Refund currency mismatch: internal=${refund.currency}, provider=${fetched.currency}`;
        } else if (
          fetched.amountPaise !== null &&
          Math.abs(fetched.amountPaise - refund.amountPaise) > this.getTolerancePaise()
        ) {
          discrepancyStatus = PaymentReconciliationStatus.AMOUNT_MISMATCH;
          discrepancyNote = `Refund amount mismatch: internal=${refund.amountPaise}p, provider=${fetched.amountPaise}p`;
        } else if (fetched.normalizedStatus === 'PENDING' && refund.status === RefundStatus.PROCESSING) {
          discrepancyStatus = PaymentReconciliationStatus.DELAYED_REFUND;
          discrepancyNote = 'Refund is still pending confirmation at the provider';
        } else if (
          (fetched.normalizedStatus === 'SUCCEEDED' && refund.status !== RefundStatus.PROCESSED) ||
          (fetched.normalizedStatus === 'FAILED' && refund.status !== RefundStatus.FAILED)
        ) {
          discrepancyStatus = PaymentReconciliationStatus.STATUS_MISMATCH;
          discrepancyNote = `Refund status mismatch: internal=${refund.status}, provider=${fetched.normalizedStatus}`;
        }
      } catch {
        discrepancyStatus = PaymentReconciliationStatus.PROVIDER_ERROR;
        discrepancyNote = 'Unable to retrieve refund status from provider for reconciliation';
      }
    }

    const reviewStatus =
      discrepancyStatus === PaymentReconciliationStatus.MATCHED
        ? PaymentReconciliationReviewStatus.NOT_REQUIRED
        : PaymentReconciliationReviewStatus.PENDING_REVIEW;

    return this.prisma.paymentReconciliationRecord.create({
      data: {
        paymentId: refund.paymentId,
        refundId: refund.id,
        orderId: refund.orderId,
        provider: refund.payment.provider,
        providerOrderRef: refund.payment.gatewayOrderRef,
        providerTransactionRef: refund.payment.gatewayPaymentRef,
        providerRefundRef: refund.providerRefundRef,
        recordType: 'REFUND',
        internalStatus: refund.status,
        providerStatus,
        internalAmountPaise: refund.amountPaise,
        providerAmountPaise,
        internalCurrency: refund.currency,
        providerCurrency,
        discrepancyStatus,
        reviewStatus,
        discrepancyNote,
      },
    });
  }

  async runBatchReconciliation(params: {
    provider?: PaymentProvider;
    limit?: number;
  }): Promise<ReconciliationRunSummary> {
    const take = Math.min(Math.max(params.limit ?? 25, 1), 100);
    const payments = await this.prisma.payment.findMany({
      where: params.provider ? { provider: params.provider } : undefined,
      orderBy: { updatedAt: 'desc' },
      take,
      select: { id: true },
    });
    const refunds = await this.prisma.refund.findMany({
      where: {
        status: { in: [RefundStatus.PROCESSING, RefundStatus.PROCESSED, RefundStatus.FAILED] },
        ...(params.provider ? { payment: { provider: params.provider } } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take,
      select: { id: true },
    });

    const records: ReconciliationRunSummary['records'] = [];
    let matched = 0;
    let discrepancies = 0;

    for (const p of payments) {
      const rec = await this.reconcilePaymentById(p.id);
      if (rec.discrepancyStatus === PaymentReconciliationStatus.MATCHED) matched++;
      else discrepancies++;
      records.push({
        id: rec.id,
        recordType: rec.recordType,
        paymentId: rec.paymentId,
        refundId: rec.refundId,
        discrepancyStatus: rec.discrepancyStatus,
        reviewStatus: rec.reviewStatus,
        discrepancyNote: rec.discrepancyNote,
      });
    }

    for (const r of refunds) {
      const rec = await this.reconcileRefundById(r.id);
      if (rec.discrepancyStatus === PaymentReconciliationStatus.MATCHED) matched++;
      else discrepancies++;
      records.push({
        id: rec.id,
        recordType: rec.recordType,
        paymentId: rec.paymentId,
        refundId: rec.refundId,
        discrepancyStatus: rec.discrepancyStatus,
        reviewStatus: rec.reviewStatus,
        discrepancyNote: rec.discrepancyNote,
      });
    }

    return {
      checkedPayments: payments.length,
      checkedRefunds: refunds.length,
      matched,
      discrepancies,
      records,
    };
  }

  async listRecords(params: {
    reviewStatus?: PaymentReconciliationReviewStatus;
    discrepancyStatus?: PaymentReconciliationStatus;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(params.page ?? 1, 1);
    const limit = Math.min(Math.max(params.limit ?? 20, 1), 100);
    const where = {
      ...(params.reviewStatus ? { reviewStatus: params.reviewStatus } : {}),
      ...(params.discrepancyStatus ? { discrepancyStatus: params.discrepancyStatus } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.paymentReconciliationRecord.findMany({
        where,
        orderBy: { checkedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.paymentReconciliationRecord.count({ where }),
    ]);

    return {
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  async reviewRecord(params: {
    recordId: string;
    reviewerUserId: string;
    reviewStatus: 'ACKNOWLEDGED' | 'RESOLVED';
    reviewNote: string;
  }) {
    const existing = await this.prisma.paymentReconciliationRecord.findUnique({
      where: { id: params.recordId },
    });
    if (!existing) {
      throw new AppException(
        'Reconciliation record not found',
        HttpStatus.NOT_FOUND,
        'RECONCILIATION_RECORD_NOT_FOUND',
      );
    }

    return this.prisma.paymentReconciliationRecord.update({
      where: { id: params.recordId },
      data: {
        reviewStatus: params.reviewStatus,
        reviewedByUserId: params.reviewerUserId,
        reviewNote: params.reviewNote.trim().slice(0, 500),
        reviewedAt: new Date(),
      },
    });
  }
}
