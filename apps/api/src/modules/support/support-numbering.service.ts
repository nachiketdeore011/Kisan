import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';

@Injectable()
export class SupportNumberingService {
  resolveKolkataYear(date: Date): number {
    const yearStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
    }).format(date);
    return Number.parseInt(yearStr, 10);
  }

  formatTicketNumber(year: number, sequenceNumber: number): string {
    return `SUP-${year}-${String(sequenceNumber).padStart(6, '0')}`;
  }

  async allocateTicketNumber(
    tx: Prisma.TransactionClient,
    issuedAt: Date = new Date(),
  ): Promise<string> {
    const ticketYear = this.resolveKolkataYear(issuedAt);

    await tx.$executeRaw`
      INSERT INTO "support_ticket_number_sequences" ("id", "ticket_year", "last_allocated_sequence", "updated_at")
      VALUES (gen_random_uuid(), ${ticketYear}, 0, CURRENT_TIMESTAMP)
      ON CONFLICT ("ticket_year") DO NOTHING
    `;

    const rows = await tx.$queryRaw<Array<{ last_allocated_sequence: number }>>`
      UPDATE "support_ticket_number_sequences"
      SET "last_allocated_sequence" = "last_allocated_sequence" + 1,
          "updated_at" = CURRENT_TIMESTAMP
      WHERE "ticket_year" = ${ticketYear}
      RETURNING "last_allocated_sequence"
    `;

    const seq = rows[0]?.last_allocated_sequence ?? 1;
    return this.formatTicketNumber(ticketYear, seq);
  }
}
