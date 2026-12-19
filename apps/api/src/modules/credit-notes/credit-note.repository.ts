import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  CreditNoteDocumentStatus,
  CreditNoteStatus,
  type CreditNoteType,
  InvoiceStatus,
  type Prisma,
} from '../../generated/prisma/client';
import type { CreditNoteLineCumulativeUsage } from './credit-note-calculator.service';

export const CREDIT_NOTE_DETAIL_INCLUDE = {
  lines: {
    orderBy: { lineNumber: 'asc' },
  },
  statusHistory: {
    orderBy: { recordedAt: 'asc' },
  },
  document: true,
  auditEvents: {
    orderBy: { recordedAt: 'asc' },
  },
} satisfies Prisma.CreditNoteInclude;

export type CreditNoteWithDetails = Prisma.CreditNoteGetPayload<{
  include: typeof CREDIT_NOTE_DETAIL_INCLUDE;
}>;

const ACTIVE_ALLOCATION_STATUSES: ReadonlyArray<CreditNoteStatus> = [
  CreditNoteStatus.DRAFT,
  CreditNoteStatus.PENDING_APPROVAL,
  CreditNoteStatus.APPROVED,
  CreditNoteStatus.ISSUED,
];

@Injectable()
export class CreditNoteRepository {
  constructor(private readonly prisma: PrismaService) {}

  runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  async lockRefundRowForUpdate(refundId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "refunds" WHERE "id" = ${refundId}::uuid FOR UPDATE`;
  }

  async lockInvoiceRowForUpdate(invoiceId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${invoiceId}::uuid FOR UPDATE`;
  }

  async lockCreditNoteRowForUpdate(
    creditNoteId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "credit_notes" WHERE "id" = ${creditNoteId}::uuid FOR UPDATE`;
  }

  async lockDocumentRowForUpdate(documentId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "credit_note_documents" WHERE "id" = ${documentId}::uuid FOR UPDATE`;
  }

  findRefundWithOrderAndInvoice(
    refundId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.refund.findUnique({
      where: { id: refundId },
      include: {
        originalInvoice: {
          include: {
            lines: { orderBy: { lineNumber: 'asc' } },
            companyTaxProfile: true,
          },
        },
        order: {
          include: {
            invoices: {
              where: { status: InvoiceStatus.ISSUED },
              include: {
                lines: { orderBy: { lineNumber: 'asc' } },
                companyTaxProfile: true,
              },
              take: 1,
            },
          },
        },
      },
    });
  }

  findInvoiceWithLinesAndProfile(
    invoiceId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.invoice.findUnique({
      where: { id: invoiceId },
      include: {
        lines: { orderBy: { lineNumber: 'asc' } },
        companyTaxProfile: true,
      },
    });
  }

  findCreditNoteWithDetailsById(
    creditNoteId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<CreditNoteWithDetails | null> {
    return client.creditNote.findUnique({
      where: { id: creditNoteId },
      include: CREDIT_NOTE_DETAIL_INCLUDE,
    });
  }

  findActiveCreditNotesForInvoice(
    invoiceId: string,
    excludeCreditNoteId: string | undefined,
    tx: Prisma.TransactionClient,
  ) {
    return tx.creditNote.findMany({
      where: {
        invoiceId,
        status: { in: [...ACTIVE_ALLOCATION_STATUSES] },
        ...(excludeCreditNoteId ? { id: { not: excludeCreditNoteId } } : {}),
      },
      include: {
        lines: true,
      },
    });
  }

  summarizeExistingInvoiceUsage(
    activeCreditNotes: Array<{
      refundId: string;
      totalCreditNoteAmountPaise: number;
      deliveryAdjustmentPaise: number;
      lines: Array<{
        invoiceLineId: string | null;
        creditedQuantity: number | null;
        creditedTaxableValuePaise: number;
        cgstAdjustmentPaise: number;
        sgstAdjustmentPaise: number;
        igstAdjustmentPaise: number;
        finalCreditedLineAmountPaise: number;
      }>;
    }>,
    targetRefundId: string,
  ): {
    alreadyCreditedInvoiceTotalPaise: number;
    alreadyCreditedDeliveryPaise: number;
    alreadyAllocatedRefundPaise: number;
    usageByLineId: Map<string, CreditNoteLineCumulativeUsage>;
  } {
    let alreadyCreditedInvoiceTotalPaise = 0;
    let alreadyCreditedDeliveryPaise = 0;
    let alreadyAllocatedRefundPaise = 0;
    const usageByLineId = new Map<string, CreditNoteLineCumulativeUsage>();

    for (const cn of activeCreditNotes) {
      alreadyCreditedInvoiceTotalPaise += cn.totalCreditNoteAmountPaise;
      alreadyCreditedDeliveryPaise += cn.deliveryAdjustmentPaise;
      if (cn.refundId === targetRefundId) {
        alreadyAllocatedRefundPaise += cn.totalCreditNoteAmountPaise;
      }

      for (const line of cn.lines) {
        if (!line.invoiceLineId) continue;
        const prev = usageByLineId.get(line.invoiceLineId) ?? {
          creditedQuantity: 0,
          creditedTaxableValuePaise: 0,
          cgstAdjustmentPaise: 0,
          sgstAdjustmentPaise: 0,
          igstAdjustmentPaise: 0,
          finalCreditedAmountPaise: 0,
        };
        prev.creditedQuantity += line.creditedQuantity ?? 0;
        prev.creditedTaxableValuePaise += line.creditedTaxableValuePaise;
        prev.cgstAdjustmentPaise += line.cgstAdjustmentPaise;
        prev.sgstAdjustmentPaise += line.sgstAdjustmentPaise;
        prev.igstAdjustmentPaise += line.igstAdjustmentPaise;
        prev.finalCreditedAmountPaise += line.finalCreditedLineAmountPaise;
        usageByLineId.set(line.invoiceLineId, prev);
      }
    }

    return {
      alreadyCreditedInvoiceTotalPaise,
      alreadyCreditedDeliveryPaise,
      alreadyAllocatedRefundPaise,
      usageByLineId,
    };
  }

  async listAdminCreditNotes(filters: {
    page: number;
    limit: number;
    creditNoteNumber?: string;
    refundId?: string;
    invoiceId?: string;
    orderId?: string;
    status?: CreditNoteStatus;
    creditNoteType?: CreditNoteType;
    financialYear?: string;
    fromDate?: Date;
    toDate?: Date;
  }): Promise<{ items: CreditNoteWithDetails[]; total: number }> {
    const where: Prisma.CreditNoteWhereInput = {
      ...(filters.creditNoteNumber
        ? { creditNoteNumber: { contains: filters.creditNoteNumber.trim(), mode: 'insensitive' } }
        : {}),
      ...(filters.refundId ? { refundId: filters.refundId } : {}),
      ...(filters.invoiceId ? { invoiceId: filters.invoiceId } : {}),
      ...(filters.orderId ? { orderId: filters.orderId } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.creditNoteType ? { creditNoteType: filters.creditNoteType } : {}),
      ...(filters.financialYear ? { financialYear: filters.financialYear } : {}),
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
      this.prisma.creditNote.findMany({
        where,
        include: CREDIT_NOTE_DETAIL_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
      }),
      this.prisma.creditNote.count({ where }),
    ]);

    return { items, total };
  }

  findOrderOwnership(
    orderId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.customerOrder.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        customerId: true,
        guestOtpVerificationStatus: true,
        guestOtpVerificationRef: true,
      },
    });
  }

  listIssuedCreditNotesForOrder(orderId: string): Promise<CreditNoteWithDetails[]> {
    return this.prisma.creditNote.findMany({
      where: {
        orderId,
        status: CreditNoteStatus.ISSUED,
      },
      include: CREDIT_NOTE_DETAIL_INCLUDE,
      orderBy: { issuedAt: 'desc' },
    });
  }

  findIssuedCreditNoteForOrderById(
    orderId: string,
    creditNoteId: string,
  ): Promise<CreditNoteWithDetails | null> {
    return this.prisma.creditNote.findFirst({
      where: {
        id: creditNoteId,
        orderId,
        status: CreditNoteStatus.ISSUED,
      },
      include: CREDIT_NOTE_DETAIL_INCLUDE,
    });
  }

  findDocumentByCreditNoteId(
    creditNoteId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.creditNoteDocument.findUnique({
      where: { creditNoteId },
    });
  }

  claimDocumentForGeneration(
    documentId: string,
    staleLockBefore: Date,
    tx: Prisma.TransactionClient,
  ) {
    return tx.creditNoteDocument.updateMany({
      where: {
        id: documentId,
        generationStatus: {
          in: [CreditNoteDocumentStatus.PENDING, CreditNoteDocumentStatus.FAILED],
        },
        OR: [{ lockedAt: null }, { lockedAt: { lt: staleLockBefore } }],
      },
      data: {
        lockedAt: new Date(),
      },
    });
  }

  findDueDocumentsForRecovery(limit: number, staleLockBefore: Date, now: Date) {
    return this.prisma.creditNoteDocument.findMany({
      where: {
        OR: [
          {
            generationStatus: CreditNoteDocumentStatus.PENDING,
            OR: [{ lockedAt: null }, { lockedAt: { lt: staleLockBefore } }],
          },
          {
            generationStatus: CreditNoteDocumentStatus.FAILED,
            nextRetryAt: { lte: now },
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  recordAuditEvent(
    data: Prisma.CreditNoteAuditEventUncheckedCreateInput,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.creditNoteAuditEvent.create({ data });
  }
}
