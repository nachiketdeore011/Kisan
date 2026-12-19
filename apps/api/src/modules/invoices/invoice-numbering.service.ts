import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';

export interface AllocatedInvoiceNumber {
  financialYear: string;
  invoiceSeries: string;
  sequenceNumber: number;
  invoiceNumber: string;
}

@Injectable()
export class InvoiceNumberingService {
  resolveFinancialYear(referenceDate: Date, financialYearStartMonth = 4): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(referenceDate);

    const yearStr = parts.find((p) => p.type === 'year')?.value;
    const monthStr = parts.find((p) => p.type === 'month')?.value;
    const year = Number(yearStr);
    const month = Number(monthStr);

    if (!Number.isInteger(year) || !Number.isInteger(month)) {
      throw new Error('Failed to resolve Asia/Kolkata date parts for financial year calculation');
    }

    if (financialYearStartMonth === 1) {
      return String(year);
    }

    const startYear = month >= financialYearStartMonth ? year : year - 1;
    const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
    return `${startYear}-${endYearShort}`;
  }

  formatInvoiceNumber(
    invoiceSeries: string,
    financialYear: string,
    sequenceNumber: number,
  ): string {
    const cleanSeries = invoiceSeries.trim().toUpperCase();
    const paddedSeq = String(sequenceNumber).padStart(4, '0');
    return `${cleanSeries}/${financialYear}/${paddedSeq}`;
  }

  async allocateNextInvoiceNumber(
    tx: Prisma.TransactionClient,
    params: {
      invoiceSeries: string;
      financialYearStartMonth: number;
      issuedAt: Date;
    },
  ): Promise<AllocatedInvoiceNumber> {
    const cleanSeries = params.invoiceSeries.trim().toUpperCase();
    const financialYear = this.resolveFinancialYear(
      params.issuedAt,
      params.financialYearStartMonth,
    );

    const rows = await tx.$queryRaw<Array<{ last_allocated_sequence: number }>>`
      INSERT INTO "invoice_number_sequences" ("id", "financial_year", "invoice_series", "last_allocated_sequence", "updated_at")
      VALUES (gen_random_uuid(), ${financialYear}, ${cleanSeries}, 1, NOW())
      ON CONFLICT ("financial_year", "invoice_series")
      DO UPDATE SET
        "last_allocated_sequence" = "invoice_number_sequences"."last_allocated_sequence" + 1,
        "updated_at" = NOW()
      RETURNING "last_allocated_sequence"
    `;

    const sequenceNumber = rows[0]?.last_allocated_sequence;
    if (!sequenceNumber || !Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
      throw new Error('Failed to allocate transactional invoice sequence number');
    }

    return {
      financialYear,
      invoiceSeries: cleanSeries,
      sequenceNumber,
      invoiceNumber: this.formatInvoiceNumber(cleanSeries, financialYear, sequenceNumber),
    };
  }
}
