import {
  CreditNoteType,
  InvoiceRoundingPolicy,
  TaxSupplyType,
} from '../../../generated/prisma/client';
import {
  CreditNoteCalculatorService,
  type CreditNoteInvoiceLineSnapshot,
} from '../credit-note-calculator.service';
import { CREDIT_NOTE_ERROR_CODES } from '../credit-note-errors';

describe('CreditNoteCalculatorService (unit)', () => {
  const calculator = new CreditNoteCalculatorService();

  const sampleLine: CreditNoteInvoiceLineSnapshot = {
    id: 'inv-line-1',
    lineNumber: 1,
    productNameSnapshot: 'Wood Pressed Groundnut Oil',
    skuSnapshot: 'OIL-GN-1L',
    hsnSacSnapshot: '15089091',
    quantity: 2,
    taxableValuePaise: 20000,
    gstRateBps: 500,
    cgstAmountPaise: 500,
    sgstAmountPaise: 500,
    igstAmountPaise: 0,
    totalTaxAmountPaise: 1000,
    finalLineAmountPaise: 21000,
  };

  it('computes partial quantity GST credit note and snaps cumulative partial credits to exact original snapshot', () => {
    const first = calculator.calculate({
      creditNoteType: CreditNoteType.GST,
      supplyType: TaxSupplyType.INTRA_STATE,
      roundingPolicy: InvoiceRoundingPolicy.NONE,
      originalInvoiceGrandTotalPaise: 21000,
      originalInvoiceTaxableValuePaise: 20000,
      originalInvoiceDeliveryChargePaise: 0,
      originalInvoiceDeliveryTaxablePaise: 0,
      originalInvoiceDeliveryTaxRateBps: 0,
      originalInvoiceDeliveryCgstPaise: 0,
      originalInvoiceDeliverySgstPaise: 0,
      originalInvoiceDeliveryIgstPaise: 0,
      refundAmountPaise: 21000,
      alreadyAllocatedRefundPaise: 0,
      alreadyCreditedInvoiceTotalPaise: 0,
      alreadyCreditedDeliveryPaise: 0,
      invoiceLines: [sampleLine],
      existingLineUsageByLineId: new Map(),
      allocations: [{ invoiceLineId: 'inv-line-1', creditedQuantity: 1 }],
    });

    expect(first.creditedTaxableValuePaise).toBe(10000);
    expect(first.cgstAdjustmentPaise).toBe(250);
    expect(first.sgstAdjustmentPaise).toBe(250);
    expect(first.totalCreditNoteAmountPaise).toBe(10500);

    // Second half
    const usage = new Map([
      [
        'inv-line-1',
        {
          creditedQuantity: 1,
          creditedTaxableValuePaise: first.creditedTaxableValuePaise,
          cgstAdjustmentPaise: first.cgstAdjustmentPaise,
          sgstAdjustmentPaise: first.sgstAdjustmentPaise,
          igstAdjustmentPaise: 0,
          finalCreditedAmountPaise: first.totalCreditNoteAmountPaise,
        },
      ],
    ]);

    const second = calculator.calculate({
      creditNoteType: CreditNoteType.GST,
      supplyType: TaxSupplyType.INTRA_STATE,
      roundingPolicy: InvoiceRoundingPolicy.NONE,
      originalInvoiceGrandTotalPaise: 21000,
      originalInvoiceTaxableValuePaise: 20000,
      originalInvoiceDeliveryChargePaise: 0,
      originalInvoiceDeliveryTaxablePaise: 0,
      originalInvoiceDeliveryTaxRateBps: 0,
      originalInvoiceDeliveryCgstPaise: 0,
      originalInvoiceDeliverySgstPaise: 0,
      originalInvoiceDeliveryIgstPaise: 0,
      refundAmountPaise: 21000,
      alreadyAllocatedRefundPaise: 10500,
      alreadyCreditedInvoiceTotalPaise: 10500,
      alreadyCreditedDeliveryPaise: 0,
      invoiceLines: [sampleLine],
      existingLineUsageByLineId: usage,
      allocations: [{ invoiceLineId: 'inv-line-1', creditedQuantity: 1 }],
    });

    expect(second.creditedTaxableValuePaise + first.creditedTaxableValuePaise).toBe(20000);
    expect(second.totalTaxAdjustmentPaise + first.totalTaxAdjustmentPaise).toBe(1000);
  });

  it('calculates inter-state IGST and supports COMMERCIAL credit notes without GST tax adjustments', () => {
    const interLine: CreditNoteInvoiceLineSnapshot = {
      ...sampleLine,
      cgstAmountPaise: 0,
      sgstAmountPaise: 0,
      igstAmountPaise: 1000,
    };

    const gstInter = calculator.calculate({
      creditNoteType: CreditNoteType.GST,
      supplyType: TaxSupplyType.INTER_STATE,
      roundingPolicy: InvoiceRoundingPolicy.NONE,
      originalInvoiceGrandTotalPaise: 21000,
      originalInvoiceTaxableValuePaise: 20000,
      originalInvoiceDeliveryChargePaise: 0,
      originalInvoiceDeliveryTaxablePaise: 0,
      originalInvoiceDeliveryTaxRateBps: 0,
      originalInvoiceDeliveryCgstPaise: 0,
      originalInvoiceDeliverySgstPaise: 0,
      originalInvoiceDeliveryIgstPaise: 0,
      refundAmountPaise: 21000,
      alreadyAllocatedRefundPaise: 0,
      alreadyCreditedInvoiceTotalPaise: 0,
      alreadyCreditedDeliveryPaise: 0,
      invoiceLines: [interLine],
      existingLineUsageByLineId: new Map(),
      allocations: [{ invoiceLineId: 'inv-line-1', creditedQuantity: 2, amountPaise: 21000 }],
    });

    expect(gstInter.igstAdjustmentPaise).toBe(1000);
    expect(gstInter.cgstAdjustmentPaise).toBe(0);

    const commercial = calculator.calculate({
      creditNoteType: CreditNoteType.COMMERCIAL,
      supplyType: TaxSupplyType.INTER_STATE,
      roundingPolicy: InvoiceRoundingPolicy.NONE,
      originalInvoiceGrandTotalPaise: 21000,
      originalInvoiceTaxableValuePaise: 20000,
      originalInvoiceDeliveryChargePaise: 0,
      originalInvoiceDeliveryTaxablePaise: 0,
      originalInvoiceDeliveryTaxRateBps: 0,
      originalInvoiceDeliveryCgstPaise: 0,
      originalInvoiceDeliverySgstPaise: 0,
      originalInvoiceDeliveryIgstPaise: 0,
      refundAmountPaise: 5000,
      alreadyAllocatedRefundPaise: 0,
      alreadyCreditedInvoiceTotalPaise: 0,
      alreadyCreditedDeliveryPaise: 0,
      invoiceLines: [interLine],
      existingLineUsageByLineId: new Map(),
      allocations: [{ invoiceLineId: 'inv-line-1', amountPaise: 5000 }],
    });

    expect(commercial.totalTaxAdjustmentPaise).toBe(0);
    expect(commercial.creditedTaxableValuePaise).toBe(5000);
    expect(commercial.totalCreditNoteAmountPaise).toBe(5000);
  });

  it('rejects missing allocations, quantity overflow, and amounts exceeding processed refund', () => {
    expect(() =>
      calculator.calculate({
        creditNoteType: CreditNoteType.GST,
        supplyType: TaxSupplyType.INTRA_STATE,
        roundingPolicy: InvoiceRoundingPolicy.NONE,
        originalInvoiceGrandTotalPaise: 21000,
        originalInvoiceTaxableValuePaise: 20000,
        originalInvoiceDeliveryChargePaise: 0,
        originalInvoiceDeliveryTaxablePaise: 0,
        originalInvoiceDeliveryTaxRateBps: 0,
        originalInvoiceDeliveryCgstPaise: 0,
        originalInvoiceDeliverySgstPaise: 0,
        originalInvoiceDeliveryIgstPaise: 0,
        refundAmountPaise: 10500,
        alreadyAllocatedRefundPaise: 0,
        alreadyCreditedInvoiceTotalPaise: 0,
        alreadyCreditedDeliveryPaise: 0,
        invoiceLines: [sampleLine],
        existingLineUsageByLineId: new Map(),
        allocations: [],
      }),
    ).toThrow(
      expect.objectContaining({
        errorCode: CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_REQUIRED,
      }),
    );

    expect(() =>
      calculator.calculate({
        creditNoteType: CreditNoteType.GST,
        supplyType: TaxSupplyType.INTRA_STATE,
        roundingPolicy: InvoiceRoundingPolicy.NONE,
        originalInvoiceGrandTotalPaise: 21000,
        originalInvoiceTaxableValuePaise: 20000,
        originalInvoiceDeliveryChargePaise: 0,
        originalInvoiceDeliveryTaxablePaise: 0,
        originalInvoiceDeliveryTaxRateBps: 0,
        originalInvoiceDeliveryCgstPaise: 0,
        originalInvoiceDeliverySgstPaise: 0,
        originalInvoiceDeliveryIgstPaise: 0,
        refundAmountPaise: 21000,
        alreadyAllocatedRefundPaise: 0,
        alreadyCreditedInvoiceTotalPaise: 0,
        alreadyCreditedDeliveryPaise: 0,
        invoiceLines: [sampleLine],
        existingLineUsageByLineId: new Map(),
        allocations: [{ invoiceLineId: 'inv-line-1', creditedQuantity: 3 }],
      }),
    ).toThrow(
      expect.objectContaining({
        errorCode: CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_EXCEEDED,
      }),
    );

    expect(() =>
      calculator.calculate({
        creditNoteType: CreditNoteType.GST,
        supplyType: TaxSupplyType.INTRA_STATE,
        roundingPolicy: InvoiceRoundingPolicy.NONE,
        originalInvoiceGrandTotalPaise: 21000,
        originalInvoiceTaxableValuePaise: 20000,
        originalInvoiceDeliveryChargePaise: 0,
        originalInvoiceDeliveryTaxablePaise: 0,
        originalInvoiceDeliveryTaxRateBps: 0,
        originalInvoiceDeliveryCgstPaise: 0,
        originalInvoiceDeliverySgstPaise: 0,
        originalInvoiceDeliveryIgstPaise: 0,
        refundAmountPaise: 5000,
        alreadyAllocatedRefundPaise: 0,
        alreadyCreditedInvoiceTotalPaise: 0,
        alreadyCreditedDeliveryPaise: 0,
        invoiceLines: [sampleLine],
        existingLineUsageByLineId: new Map(),
        allocations: [{ invoiceLineId: 'inv-line-1', creditedQuantity: 1, amountPaise: 10500 }],
      }),
    ).toThrow(
      expect.objectContaining({
        errorCode: CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_AMOUNT_EXCEEDS_REFUND,
      }),
    );
  });
});
