import { createHash } from 'node:crypto';
import { TaxSupplyType } from '../../../generated/prisma/client';
import { InvoicePdfService } from '../invoice-pdf.service';

describe('InvoicePdfService (unit)', () => {
  const pdfService = new InvoicePdfService();

  it('generates a searchable PDF containing immutable invoice snapshot details and accurate SHA-256 checksum', async () => {
    const result = await pdfService.generatePdf({
      invoiceNumber: 'INV/2026-27/0001',
      invoiceType: 'B2B',
      status: 'ISSUED',
      financialYear: '2026-27',
      issuedAt: new Date('2026-12-16T10:30:00.000Z'),
      supplyType: TaxSupplyType.INTRA_STATE,
      placeOfSupplyStateName: 'Maharashtra',
      placeOfSupplyStateCode: '27',
      sellerLegalName: 'Configured Seller Legal Name Pvt Ltd',
      sellerGstin: '27AABCU9603R1ZM',
      sellerStateName: 'Maharashtra',
      sellerStateCode: '27',
      sellerAddressLines: ['Plot 42, Industrial Area', 'Pune, Maharashtra, 411001'],
      sellerContactText: 'Tel: +919000000000',
      buyerName: 'Buyer Natural Stores LLP',
      buyerGstin: '27AADCB2230M1Z2',
      buyerGstinVerified: false,
      buyerBillingAddressLines: ['10 MG Road', 'Mumbai, Maharashtra, 400001'],
      buyerShippingAddressLines: null,
      totalItemValuePaise: 10500,
      discountAmountPaise: 0,
      taxableValuePaise: 10000,
      cgstAmountPaise: 250,
      sgstAmountPaise: 250,
      igstAmountPaise: 0,
      totalTaxAmountPaise: 500,
      deliveryChargePaise: 0,
      deliveryTaxRateBps: 0,
      packagingFeePaise: 0,
      roundingAdjustmentPaise: 0,
      grandTotalPaise: 10500,
      invoiceTerms: 'Subject to Pune jurisdiction',
      lines: [
        {
          lineNumber: 1,
          productNameSnapshot: 'Wood Pressed Groundnut Oil',
          variantNameSnapshot: '1L',
          skuSnapshot: 'OIL-GN-1L',
          hsnSacSnapshot: '15089091',
          quantity: 1,
          unitPricePaise: 10500,
          discountAllocationPaise: 0,
          taxableValuePaise: 10000,
          gstRateBps: 500,
          cgstAmountPaise: 250,
          sgstAmountPaise: 250,
          igstAmountPaise: 0,
          totalTaxAmountPaise: 500,
          finalLineAmountPaise: 10500,
        },
      ],
    });

    expect(result.mimeType).toBe('application/pdf');
    expect(result.fileSizeBytes).toBe(result.buffer.length);
    expect(result.buffer.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    expect(result.sha256Checksum).toBe(createHash('sha256').update(result.buffer).digest('hex'));

    const raw = result.buffer.toString('latin1');
    const decodedHex = Array.from(raw.matchAll(/<([0-9a-fA-F]+)>/g), (m) =>
      Buffer.from(m[1]!, 'hex').toString('latin1'),
    ).join('');
    const searchableText = `${raw}\n${decodedHex}`;
    expect(searchableText).toContain('INV/2026-27/0001');
    expect(searchableText).toContain('27AABCU9603R1ZM');
    expect(searchableText).toContain('27AADCB2230M1Z2');
    expect(searchableText).toContain('Unverified (format validated only)');
    expect(searchableText).toContain('15089091');
  });
});
