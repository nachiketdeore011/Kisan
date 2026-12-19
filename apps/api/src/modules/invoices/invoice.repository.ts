import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  type CompanyTaxProfile,
  type Invoice,
  type InvoiceAuditEvent,
  InvoiceDocumentStatus,
  InvoiceStatus,
  type InvoiceType,
  type Prisma,
  type ProductTaxClassification,
} from '../../generated/prisma/client';

export const INVOICE_DETAIL_INCLUDE = {
  lines: {
    orderBy: { lineNumber: 'asc' },
  },
  document: true,
  auditEvents: {
    orderBy: { recordedAt: 'asc' },
  },
} satisfies Prisma.InvoiceInclude;

export type InvoiceWithDetails = Prisma.InvoiceGetPayload<{
  include: typeof INVOICE_DETAIL_INCLUDE;
}>;

@Injectable()
export class InvoiceRepository {
  constructor(private readonly prisma: PrismaService) {}

  runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(fn);
  }

  async lockOrderRowForUpdate(orderId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "customer_orders" WHERE "id" = ${orderId}::uuid FOR UPDATE`;
  }

  async lockInvoiceDocumentRowForUpdate(
    documentId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "invoice_documents" WHERE "id" = ${documentId}::uuid FOR UPDATE`;
  }

  findOrderForInvoicing(
    orderId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.customerOrder.findUnique({
      where: { id: orderId },
      include: {
        customer: {
          include: {
            user: {
              select: {
                id: true,
                email: true,
                mobileNumber: true,
              },
            },
            addresses: {
              where: { isDefault: true },
              take: 1,
            },
            businessProfile: true,
          },
        },
        items: {
          orderBy: { createdAt: 'asc' },
          include: {
            productVariant: {
              select: {
                id: true,
                productId: true,
                sku: true,
              },
            },
          },
        },
        addressSnapshot: true,
        businessProfile: true,
        fulfilment: {
          include: {
            pickupWarehouse: {
              select: {
                id: true,
                name: true,
                city: true,
                state: true,
                pinCode: true,
              },
            },
          },
        },
        payments: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });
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

  findIssuedInvoiceByOrderId(
    orderId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<InvoiceWithDetails | null> {
    return client.invoice.findFirst({
      where: {
        orderId,
        status: InvoiceStatus.ISSUED,
      },
      include: INVOICE_DETAIL_INCLUDE,
    });
  }

  findInvoiceWithDetailsById(
    invoiceId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<InvoiceWithDetails | null> {
    return client.invoice.findUnique({
      where: { id: invoiceId },
      include: INVOICE_DETAIL_INCLUDE,
    });
  }

  async listAdminInvoices(filters: {
    page: number;
    limit: number;
    invoiceNumber?: string;
    orderId?: string;
    invoiceType?: InvoiceType;
    financialYear?: string;
    status?: InvoiceStatus;
    fromDate?: Date;
    toDate?: Date;
  }): Promise<{ items: InvoiceWithDetails[]; total: number }> {
    const where: Prisma.InvoiceWhereInput = {
      ...(filters.invoiceNumber
        ? { invoiceNumber: { contains: filters.invoiceNumber.trim(), mode: 'insensitive' } }
        : {}),
      ...(filters.orderId ? { orderId: filters.orderId } : {}),
      ...(filters.invoiceType ? { invoiceType: filters.invoiceType } : {}),
      ...(filters.financialYear ? { financialYear: filters.financialYear } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.fromDate || filters.toDate
        ? {
            issuedAt: {
              ...(filters.fromDate ? { gte: filters.fromDate } : {}),
              ...(filters.toDate ? { lte: filters.toDate } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        include: INVOICE_DETAIL_INCLUDE,
        orderBy: { issuedAt: 'desc' },
        skip: (filters.page - 1) * filters.limit,
        take: filters.limit,
      }),
      this.prisma.invoice.count({ where }),
    ]);

    return { items, total };
  }

  findActiveCompanyTaxProfile(
    atTime: Date,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<CompanyTaxProfile | null> {
    return client.companyTaxProfile.findFirst({
      where: {
        isActive: true,
        effectiveFrom: { lte: atTime },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: atTime } }],
      },
      orderBy: { version: 'desc' },
    });
  }

  findCompanyTaxProfileById(
    id: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<CompanyTaxProfile | null> {
    return client.companyTaxProfile.findUnique({ where: { id } });
  }

  async findMaxCompanyTaxProfileVersion(tx: Prisma.TransactionClient): Promise<number> {
    const res = await tx.companyTaxProfile.aggregate({
      _max: { version: true },
    });
    return res._max.version ?? 0;
  }

  async findEffectiveProductTaxClassification(
    params: {
      productId: string | null;
      productVariantId: string | null;
      atTime: Date;
    },
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<ProductTaxClassification | null> {
    if (params.productVariantId) {
      const variantMatch = await client.productTaxClassification.findFirst({
        where: {
          productVariantId: params.productVariantId,
          isActive: true,
          effectiveFrom: { lte: params.atTime },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: params.atTime } }],
        },
        orderBy: { effectiveFrom: 'desc' },
      });
      if (variantMatch) {
        return variantMatch;
      }
    }

    if (params.productId) {
      return client.productTaxClassification.findFirst({
        where: {
          productId: params.productId,
          productVariantId: null,
          isActive: true,
          effectiveFrom: { lte: params.atTime },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: params.atTime } }],
        },
        orderBy: { effectiveFrom: 'desc' },
      });
    }

    return null;
  }

  recordAuditEvent(
    data: Prisma.InvoiceAuditEventUncheckedCreateInput,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<InvoiceAuditEvent> {
    return client.invoiceAuditEvent.create({ data });
  }

  findDocumentByInvoiceId(
    invoiceId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    return client.invoiceDocument.findUnique({
      where: { invoiceId },
    });
  }

  claimDocumentForGeneration(
    documentId: string,
    staleLockBefore: Date,
    tx: Prisma.TransactionClient,
  ) {
    return tx.invoiceDocument.updateMany({
      where: {
        id: documentId,
        generationStatus: {
          in: [InvoiceDocumentStatus.PENDING, InvoiceDocumentStatus.FAILED],
        },
        OR: [{ lockedAt: null }, { lockedAt: { lt: staleLockBefore } }],
      },
      data: {
        lockedAt: new Date(),
      },
    });
  }

  findDueDocumentsForRecovery(limit: number, staleLockBefore: Date, now: Date) {
    return this.prisma.invoiceDocument.findMany({
      where: {
        OR: [
          {
            generationStatus: InvoiceDocumentStatus.PENDING,
            OR: [{ lockedAt: null }, { lockedAt: { lt: staleLockBefore } }],
          },
          {
            generationStatus: InvoiceDocumentStatus.FAILED,
            nextRetryAt: { lte: now },
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  findInvoiceForCreditNoteContext(
    orderId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<(Invoice & { lines: Prisma.InvoiceLineGetPayload<object>[] }) | null> {
    return client.invoice.findFirst({
      where: {
        orderId,
        status: InvoiceStatus.ISSUED,
      },
      include: {
        lines: {
          orderBy: { lineNumber: 'asc' },
        },
      },
    });
  }
}
