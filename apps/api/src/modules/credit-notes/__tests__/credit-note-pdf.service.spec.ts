import { createHash } from 'node:crypto';
import { CreditNoteStatus, CreditNoteType, TaxSupplyType } from '../../../generated/prisma/client';
import { CreditNotePdfService } from '../credit-note-pdf.service';

describe('CreditNotePdfService (unit)', () => {
  const pdfService = new CreditNotePdfService();

  it('generates a searchable credit note PDF referencing original invoice, reason, and tax adjustments', async () => {
    const result = await pdfService.generatePdf({
      creditNoteNumber: 'CN/2026-27/0001',
      creditNoteType: CreditNoteType.GST,
      status: CreditNoteStatus.ISSUED,
      financialYear: '2026-27',
      issuedAt: new Date('2026-12-18T12:00:00.000Z'),
      originalInvoiceNumber: 'INV/2026-27/0001',
      originalInvoiceIssuedAt: new Date('2026-12-16T10:30:00.000Z'),
      reason: 'Customer returned unopened bottle',
      supplyType: TaxSupplyType.INTRA_STATE,
      placeOfSupplyStateName: 'Maharashtra',
      placeOfSupplyStateCode: '27',
      sellerLegalName: 'Configured Seller Legal Name Pvt Ltd',
      sellerGstin: '27AABCU9603R1ZM',
      sellerStateName: 'Maharashtra',
      sellerStateCode: '27',
      sellerAddressLines: ['Plot 42, Industrial Area', 'Pune, Maharashtra, 411001'],
      sellerContactText: null,
      buyerName: 'Buyer Natural Stores LLP',
      buyerGstin: '27AADCB2230M1Z2',
      buyerGstinVerified: true,
      buyerBillingAddressLines: ['10 MG Road', 'Mumbai, Maharashtra, 400001'],
      creditedTaxableValuePaise: 10000,
      cgstAdjustmentPaise: 250,
      sgstAdjustmentPaise: 250,
      igstAdjustmentPaise: 0,
      totalTaxAdjustmentPaise: 500,
      deliveryAdjustmentPaise: 0,
      otherAdjustmentsPaise: 0,
      roundingAdjustmentPaise: 0,
      totalCreditNoteAmountPaise: 10500,
      invoiceTerms: null,
      lines: [
        {
          lineNumber: 1,
          productNameSnapshot: 'Wood Pressed Groundnut Oil',
          skuSnapshot: 'OIL-GN-1L',
          hsnSacSnapshot: '15089091',
          originalQuantity: 2,
          creditedQuantity: 1,
          creditedTaxableValuePaise: 10000,
          originalGstRateBps: 500,
          cgstAdjustmentPaise: 250,
          sgstAdjustmentPaise: 250,
          igstAdjustmentPaise: 0,
          totalTaxAdjustmentPaise: 500,
          finalCreditedLineAmountPaise: 10500,
        },
      ],
    });

    expect(result.mimeType).toBe('application/pdf');
    expect(result.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(result.sha256Checksum).toBe(createHash('sha256').update(result.buffer).digest('hex'));

    const raw = result.buffer.toString('latin1');
    const decodedHex = Array.from(raw.matchAll(/<([0-9a-fA-F]+)>/g), (m) =>
      Buffer.from(m[1]!, 'hex').toString('latin1'),
    ).join('');
    const searchableText = `${raw}\n${decodedHex}`;
    expect(searchableText).toContain('CN/2026-27/0001');
    expect(searchableText).toContain('INV/2026-27/0001');
    expect(searchableText).toContain('Customer returned unopened bottle');
    expect(searchableText).toContain('15089091');
  });
});
