import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { InvoiceNumberingService } from '../invoices/invoice-numbering.service';

export interface AllocatedCreditNoteNumber {
  financialYear: string;
  creditNoteSeries: string;
  sequenceNumber: number;
  creditNoteNumber: string;
}

@Injectable()
export class CreditNoteNumberingService {
  constructor(private readonly invoiceNumberingService: InvoiceNumberingService) {}

  resolveFinancialYear(referenceDate: Date, financialYearStartMonth = 4): string {
    return this.invoiceNumberingService.resolveFinancialYear(
      referenceDate,
      financialYearStartMonth,
    );
  }

  formatCreditNoteNumber(
    creditNoteSeries: string,
    financialYear: string,
    sequenceNumber: number,
  ): string {
    const cleanSeries = creditNoteSeries.trim().toUpperCase();
    const paddedSeq = String(sequenceNumber).padStart(4, '0');
    return `${cleanSeries}/${financialYear}/${paddedSeq}`;
  }

  async allocateNextCreditNoteNumber(
    tx: Prisma.TransactionClient,
    params: {
      creditNoteSeries: string;
      financialYearStartMonth: number;
      issuedAt: Date;
    },
  ): Promise<AllocatedCreditNoteNumber> {
    const cleanSeries = params.creditNoteSeries.trim().toUpperCase();
    const financialYear = this.resolveFinancialYear(
      params.issuedAt,
      params.financialYearStartMonth,
    );

    const rows = await tx.$queryRaw<Array<{ last_allocated_sequence: number }>>`
      INSERT INTO "credit_note_number_sequences" ("id", "financial_year", "credit_note_series", "last_allocated_sequence", "updated_at")
      VALUES (gen_random_uuid(), ${financialYear}, ${cleanSeries}, 1, NOW())
      ON CONFLICT ("financial_year", "credit_note_series")
      DO UPDATE SET
        "last_allocated_sequence" = "credit_note_number_sequences"."last_allocated_sequence" + 1,
        "updated_at" = NOW()
      RETURNING "last_allocated_sequence"
    `;

    const sequenceNumber = rows[0]?.last_allocated_sequence;
    if (!sequenceNumber || !Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
      throw new Error('Failed to allocate transactional credit note sequence number');
    }

    return {
      financialYear,
      creditNoteSeries: cleanSeries,
      sequenceNumber,
      creditNoteNumber: this.formatCreditNoteNumber(cleanSeries, financialYear, sequenceNumber),
    };
  }
}
