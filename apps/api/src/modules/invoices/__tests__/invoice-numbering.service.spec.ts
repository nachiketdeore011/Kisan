import { InvoiceNumberingService } from '../invoice-numbering.service';

describe('InvoiceNumberingService (unit)', () => {
  const numbering = new InvoiceNumberingService();

  it('resolves Indian financial years accurately at Asia/Kolkata midnight boundary', () => {
    // 2026-03-31 23:59:59.999 IST == 2026-03-31T18:29:59.999Z -> FY 2025-26
    expect(numbering.resolveFinancialYear(new Date('2026-03-31T18:29:59.999Z'), 4)).toBe('2025-26');
    // 2026-04-01 00:00:00.000 IST == 2026-03-31T18:30:00.000Z -> FY 2026-27
    expect(numbering.resolveFinancialYear(new Date('2026-03-31T18:30:00.000Z'), 4)).toBe('2026-27');
    // Calendar year configuration
    expect(numbering.resolveFinancialYear(new Date('2026-02-15T10:00:00.000Z'), 1)).toBe('2026');
  });

  it('formats invoice numbers cleanly with zero-padded sequence', () => {
    expect(numbering.formatInvoiceNumber('inv', '2026-27', 1)).toBe('INV/2026-27/0001');
    expect(numbering.formatInvoiceNumber('KISAN', '2026-27', 1245)).toBe('KISAN/2026-27/1245');
  });
});
