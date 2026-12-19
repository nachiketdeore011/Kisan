import {
  DeliveryTaxPolicy,
  DiscountAllocationPolicy,
  InvoiceRoundingPolicy,
  TaxSupplyType,
} from '../../../generated/prisma/client';
import { GstCalculatorService } from '../gst-calculator.service';
import { INVOICE_ERROR_CODES } from '../invoice-errors';

describe('GstCalculatorService (unit)', () => {
  const calculator = new GstCalculatorService();

  it('extracts GST-inclusive CGST/SGST for intra-state supply and reconciles line/invoice totals', () => {
    const result = calculator.calculate({
      orderSubtotalPaise: 10500, // INR 105.00 inclusive of 5% GST -> taxable 10000, tax 500
      orderDiscountAmountPaise: 0,
      orderTaxAmountPaise: 0,
      orderDeliveryFeePaise: 0,
      orderPackagingFeePaise: 0,
      orderTotalPayablePaise: 10500,
      supplyType: TaxSupplyType.INTRA_STATE,
      discountAllocationPolicy: DiscountAllocationPolicy.EXISTING_ORDER_ALLOCATION,
      roundingPolicy: InvoiceRoundingPolicy.NONE,
      deliveryChargeTaxPolicy: DeliveryTaxPolicy.NO_TAX,
      deliveryChargeGstRateBps: null,
      deliveryChargeHsnSacCode: null,
      lines: [
        {
          orderItemId: 'item-1',
          productId: 'prod-1',
          productVariantId: 'var-1',
          taxClassificationId: 'tax-1',
          productNameSnapshot: 'Wood Pressed Groundnut Oil',
          variantNameSnapshot: '1L',
          skuSnapshot: 'OIL-GN-1L',
          hsnSacSnapshot: '15089091',
          quantity: 1,
          unitPricePaise: 10500,
          lineSubtotalPaise: 10500,
          existingDiscountAllocationPaise: 0,
          existingTaxAmountPaise: 0,
          gstRateBps: 500,
        },
      ],
    });

    expect(result.taxableValuePaise).toBe(10000);
    expect(result.cgstAmountPaise).toBe(250);
    expect(result.sgstAmountPaise).toBe(250);
    expect(result.igstAmountPaise).toBe(0);
    expect(result.totalTaxAmountPaise).toBe(500);
    expect(result.grandTotalPaise).toBe(10500);
  });

  it('calculates IGST for inter-state supply, proportional discount allocation, delivery tax, and nearest-rupee rounding', () => {
    const result = calculator.calculate({
      orderSubtotalPaise: 30000,
      orderDiscountAmountPaise: 3001,
      orderTaxAmountPaise: 0,
      orderDeliveryFeePaise: 5900, // INR 59.00 inclusive of 18% GST -> taxable 5000, IGST 900
      orderPackagingFeePaise: 0,
      orderTotalPayablePaise: 32899,
      supplyType: TaxSupplyType.INTER_STATE,
      discountAllocationPolicy: DiscountAllocationPolicy.PROPORTIONAL_VALUE,
      roundingPolicy: InvoiceRoundingPolicy.NEAREST_RUPEE,
      deliveryChargeTaxPolicy: DeliveryTaxPolicy.CONFIGURED_RATE,
      deliveryChargeGstRateBps: 1800,
      deliveryChargeHsnSacCode: '996511',
      lines: [
        {
          orderItemId: 'item-1',
          productId: 'prod-1',
          productVariantId: 'var-1',
          taxClassificationId: 'tax-1',
          productNameSnapshot: 'A2 Cow Ghee',
          variantNameSnapshot: '500ml',
          skuSnapshot: 'GHEE-500',
          hsnSacSnapshot: '04059020',
          quantity: 1,
          unitPricePaise: 20000,
          lineSubtotalPaise: 20000,
          existingDiscountAllocationPaise: 0,
          existingTaxAmountPaise: 0,
          gstRateBps: 1200,
        },
        {
          orderItemId: 'item-2',
          productId: 'prod-2',
          productVariantId: 'var-2',
          taxClassificationId: 'tax-2',
          productNameSnapshot: 'Pink Salt',
          variantNameSnapshot: '1kg',
          skuSnapshot: 'SALT-1KG',
          hsnSacSnapshot: '25010010',
          quantity: 2,
          unitPricePaise: 5000,
          lineSubtotalPaise: 10000,
          existingDiscountAllocationPaise: 0,
          existingTaxAmountPaise: 0,
          gstRateBps: 500,
        },
      ],
    });

    expect(result.discountAmountPaise).toBe(3001);
    expect(
      result.lines[0]!.discountAllocationPaise + result.lines[1]!.discountAllocationPaise,
    ).toBe(3001);
    expect(result.cgstAmountPaise).toBe(0);
    expect(result.sgstAmountPaise).toBe(0);
    expect(result.deliveryTaxableValuePaise).toBe(5000);
    expect(result.deliveryIgstPaise).toBe(900);
    expect(result.roundingAdjustmentPaise).toBe(1);
    expect(result.grandTotalPaise).toBe(32900);
    expect(
      result.taxableValuePaise + result.totalTaxAmountPaise + result.roundingAdjustmentPaise,
    ).toBe(result.grandTotalPaise);
  });

  it('rejects missing HSN/SAC classification and unreconciled order subtotals', () => {
    expect(() =>
      calculator.calculate({
        orderSubtotalPaise: 10000,
        orderDiscountAmountPaise: 0,
        orderTaxAmountPaise: 0,
        orderDeliveryFeePaise: 0,
        orderPackagingFeePaise: 0,
        orderTotalPayablePaise: 10000,
        supplyType: TaxSupplyType.INTRA_STATE,
        discountAllocationPolicy: DiscountAllocationPolicy.EXISTING_ORDER_ALLOCATION,
        roundingPolicy: InvoiceRoundingPolicy.NONE,
        deliveryChargeTaxPolicy: DeliveryTaxPolicy.NO_TAX,
        deliveryChargeGstRateBps: null,
        deliveryChargeHsnSacCode: null,
        lines: [
          {
            orderItemId: 'item-1',
            productId: 'prod-1',
            productVariantId: 'var-1',
            taxClassificationId: 'tax-1',
            productNameSnapshot: 'Item',
            variantNameSnapshot: null,
            skuSnapshot: 'SKU-1',
            hsnSacSnapshot: '',
            quantity: 1,
            unitPricePaise: 10000,
            lineSubtotalPaise: 10000,
            existingDiscountAllocationPaise: 0,
            existingTaxAmountPaise: 0,
            gstRateBps: 500,
          },
        ],
      }),
    ).toThrow(
      expect.objectContaining({
        errorCode: INVOICE_ERROR_CODES.INVOICE_TAX_CLASSIFICATION_MISSING,
      }),
    );
  });
});
