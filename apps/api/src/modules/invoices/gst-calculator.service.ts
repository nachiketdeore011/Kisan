import { HttpStatus, Injectable } from '@nestjs/common';
import {
  DeliveryTaxPolicy,
  DiscountAllocationPolicy,
  InvoiceRoundingPolicy,
  TaxSupplyType,
} from '../../generated/prisma/client';
import { INVOICE_ERROR_CODES, InvoiceException } from './invoice-errors';

export interface GstLineInput {
  orderItemId: string | null;
  productId: string | null;
  productVariantId: string | null;
  taxClassificationId: string;
  productNameSnapshot: string;
  variantNameSnapshot: string | null;
  skuSnapshot: string;
  hsnSacSnapshot: string;
  quantity: number;
  unitPricePaise: number;
  lineSubtotalPaise: number;
  existingDiscountAllocationPaise: number;
  existingTaxAmountPaise: number;
  gstRateBps: number;
}

export interface GstCalculationInput {
  orderSubtotalPaise: number;
  orderDiscountAmountPaise: number;
  orderTaxAmountPaise: number;
  orderDeliveryFeePaise: number;
  orderPackagingFeePaise: number;
  orderTotalPayablePaise: number;
  supplyType: TaxSupplyType;
  discountAllocationPolicy: DiscountAllocationPolicy;
  roundingPolicy: InvoiceRoundingPolicy;
  deliveryChargeTaxPolicy: DeliveryTaxPolicy;
  deliveryChargeGstRateBps: number | null;
  deliveryChargeHsnSacCode: string | null;
  lines: GstLineInput[];
}

export interface CalculatedInvoiceLine {
  lineNumber: number;
  orderItemId: string | null;
  productId: string | null;
  productVariantId: string | null;
  taxClassificationId: string;
  productNameSnapshot: string;
  variantNameSnapshot: string | null;
  skuSnapshot: string;
  hsnSacSnapshot: string;
  quantity: number;
  unitPricePaise: number;
  grossLineAmountPaise: number;
  discountAllocationPaise: number;
  taxableValuePaise: number;
  gstRateBps: number;
  cgstRateBps: number;
  sgstRateBps: number;
  igstRateBps: number;
  cgstAmountPaise: number;
  sgstAmountPaise: number;
  igstAmountPaise: number;
  totalTaxAmountPaise: number;
  finalLineAmountPaise: number;
}

export interface GstCalculationResult {
  supplyType: TaxSupplyType;
  lines: CalculatedInvoiceLine[];
  totalItemValuePaise: number;
  discountAmountPaise: number;
  taxableValuePaise: number;
  cgstAmountPaise: number;
  sgstAmountPaise: number;
  igstAmountPaise: number;
  totalTaxAmountPaise: number;
  deliveryChargePaise: number;
  deliveryTaxableValuePaise: number;
  deliveryTaxRateBps: number;
  deliveryCgstPaise: number;
  deliverySgstPaise: number;
  deliveryIgstPaise: number;
  packagingFeePaise: number;
  roundingAdjustmentPaise: number;
  grandTotalPaise: number;
}

@Injectable()
export class GstCalculatorService {
  calculate(input: GstCalculationInput): GstCalculationResult {
    if (input.lines.length === 0) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        'Order contains no line items for invoice calculation',
      );
    }

    for (const line of input.lines) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
          'Invoice line quantity must be a positive integer',
        );
      }
      if (!Number.isInteger(line.unitPricePaise) || line.unitPricePaise <= 0) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
          'Invoice line unit price must be a positive integer in paise',
        );
      }
      if (line.unitPricePaise * line.quantity !== line.lineSubtotalPaise) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
          'Order line subtotal does not reconcile with unit price multiplied by quantity',
        );
      }
      if (!Number.isInteger(line.gstRateBps) || line.gstRateBps < 0 || line.gstRateBps > 10000) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_TAX_CLASSIFICATION_MISSING,
          'Product GST rate configuration is invalid',
        );
      }
      if (!line.hsnSacSnapshot || line.hsnSacSnapshot.trim().length < 2) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_TAX_CLASSIFICATION_MISSING,
          'Verified HSN/SAC code is missing for product line',
        );
      }
    }

    const totalItemValuePaise = input.lines.reduce((sum, l) => sum + l.lineSubtotalPaise, 0);
    if (totalItemValuePaise !== input.orderSubtotalPaise) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        'Order item subtotals do not reconcile with order subtotal',
      );
    }

    const discountAllocations = this.allocateDiscounts(
      input.lines,
      input.orderDiscountAmountPaise,
      input.discountAllocationPolicy,
    );

    const calculatedLines: CalculatedInvoiceLine[] = [];
    let itemTaxableSum = 0;
    let itemCgstSum = 0;
    let itemSgstSum = 0;
    let itemIgstSum = 0;
    let itemFinalSum = 0;

    for (let i = 0; i < input.lines.length; i += 1) {
      const line = input.lines[i]!;
      const discountAllocationPaise = discountAllocations[i]!;
      const grossLineAmountPaise = line.lineSubtotalPaise;
      const inclusiveLineTotalPaise =
        grossLineAmountPaise - discountAllocationPaise + line.existingTaxAmountPaise;

      if (inclusiveLineTotalPaise < 0) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
          'Line discount exceeds gross line amount',
        );
      }

      const taxBreakdown = this.extractGstFromInclusiveAmount(
        inclusiveLineTotalPaise,
        line.gstRateBps,
        input.supplyType,
      );

      itemTaxableSum += taxBreakdown.taxableValuePaise;
      itemCgstSum += taxBreakdown.cgstAmountPaise;
      itemSgstSum += taxBreakdown.sgstAmountPaise;
      itemIgstSum += taxBreakdown.igstAmountPaise;
      itemFinalSum += inclusiveLineTotalPaise;

      calculatedLines.push({
        lineNumber: i + 1,
        orderItemId: line.orderItemId,
        productId: line.productId,
        productVariantId: line.productVariantId,
        taxClassificationId: line.taxClassificationId,
        productNameSnapshot: line.productNameSnapshot,
        variantNameSnapshot: line.variantNameSnapshot,
        skuSnapshot: line.skuSnapshot,
        hsnSacSnapshot: line.hsnSacSnapshot.trim(),
        quantity: line.quantity,
        unitPricePaise: line.unitPricePaise,
        grossLineAmountPaise,
        discountAllocationPaise,
        taxableValuePaise: taxBreakdown.taxableValuePaise,
        gstRateBps: line.gstRateBps,
        cgstRateBps: taxBreakdown.cgstRateBps,
        sgstRateBps: taxBreakdown.sgstRateBps,
        igstRateBps: taxBreakdown.igstRateBps,
        cgstAmountPaise: taxBreakdown.cgstAmountPaise,
        sgstAmountPaise: taxBreakdown.sgstAmountPaise,
        igstAmountPaise: taxBreakdown.igstAmountPaise,
        totalTaxAmountPaise: taxBreakdown.totalTaxAmountPaise,
        finalLineAmountPaise: inclusiveLineTotalPaise,
      });
    }

    const deliveryCalc = this.calculateDeliveryTax(
      input.orderDeliveryFeePaise,
      input.deliveryChargeTaxPolicy,
      input.deliveryChargeGstRateBps,
      input.deliveryChargeHsnSacCode,
      calculatedLines,
      input.supplyType,
    );

    const taxableValuePaise = itemTaxableSum + deliveryCalc.deliveryTaxableValuePaise;
    const cgstAmountPaise = itemCgstSum + deliveryCalc.deliveryCgstPaise;
    const sgstAmountPaise = itemSgstSum + deliveryCalc.deliverySgstPaise;
    const igstAmountPaise = itemIgstSum + deliveryCalc.deliveryIgstPaise;
    const totalTaxAmountPaise = cgstAmountPaise + sgstAmountPaise + igstAmountPaise;

    const preRoundingTotalPaise =
      itemFinalSum + input.orderDeliveryFeePaise + input.orderPackagingFeePaise;

    if (preRoundingTotalPaise !== input.orderTotalPayablePaise) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        'Calculated invoice pre-rounding total does not reconcile with order payable amount',
      );
    }

    const { roundingAdjustmentPaise, grandTotalPaise } = this.applyRoundingPolicy(
      preRoundingTotalPaise,
      input.roundingPolicy,
    );

    const nonTaxableDeliveryAndPackagingPaise =
      (input.deliveryChargeTaxPolicy === DeliveryTaxPolicy.NO_TAX
        ? input.orderDeliveryFeePaise
        : 0) + input.orderPackagingFeePaise;

    if (
      taxableValuePaise +
        totalTaxAmountPaise +
        nonTaxableDeliveryAndPackagingPaise +
        roundingAdjustmentPaise !==
      grandTotalPaise
    ) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        'Invoice summary totals failed mathematical reconciliation',
      );
    }

    if (input.orderTaxAmountPaise > 0 && input.orderTaxAmountPaise !== totalTaxAmountPaise) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        'Order pre-recorded tax amount does not reconcile with verified GST calculation',
      );
    }

    return {
      supplyType: input.supplyType,
      lines: calculatedLines,
      totalItemValuePaise,
      discountAmountPaise: input.orderDiscountAmountPaise,
      taxableValuePaise,
      cgstAmountPaise,
      sgstAmountPaise,
      igstAmountPaise,
      totalTaxAmountPaise,
      deliveryChargePaise: input.orderDeliveryFeePaise,
      deliveryTaxableValuePaise: deliveryCalc.deliveryTaxableValuePaise,
      deliveryTaxRateBps: deliveryCalc.deliveryTaxRateBps,
      deliveryCgstPaise: deliveryCalc.deliveryCgstPaise,
      deliverySgstPaise: deliveryCalc.deliverySgstPaise,
      deliveryIgstPaise: deliveryCalc.deliveryIgstPaise,
      packagingFeePaise: input.orderPackagingFeePaise,
      roundingAdjustmentPaise,
      grandTotalPaise,
    };
  }

  private allocateDiscounts(
    lines: GstLineInput[],
    totalDiscountPaise: number,
    policy: DiscountAllocationPolicy,
  ): number[] {
    if (totalDiscountPaise === 0) {
      return lines.map(() => 0);
    }

    if (totalDiscountPaise < 0) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        'Order discount cannot be negative',
      );
    }

    const totalGross = lines.reduce((sum, l) => sum + l.lineSubtotalPaise, 0);
    if (totalDiscountPaise > totalGross) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        'Order discount cannot exceed total item value',
      );
    }

    if (policy === DiscountAllocationPolicy.EXISTING_ORDER_ALLOCATION) {
      const existingSum = lines.reduce((sum, l) => sum + l.existingDiscountAllocationPaise, 0);
      if (existingSum === totalDiscountPaise) {
        for (const l of lines) {
          if (
            l.existingDiscountAllocationPaise < 0 ||
            l.existingDiscountAllocationPaise > l.lineSubtotalPaise
          ) {
            throw new InvoiceException(
              HttpStatus.CONFLICT,
              INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
              'Existing line discount allocation is out of bounds',
            );
          }
        }
        return lines.map((l) => l.existingDiscountAllocationPaise);
      }

      if (existingSum > 0 && existingSum !== totalDiscountPaise) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
          'Existing line discount allocations do not sum to order discount total',
        );
      }
    }

    // Deterministic BigInt proportional largest-remainder allocation
    const totalDiscountBig = BigInt(totalDiscountPaise);
    const totalGrossBig = BigInt(totalGross);
    const shares = lines.map((line, index) => {
      const numerator = totalDiscountBig * BigInt(line.lineSubtotalPaise);
      const base = Number(numerator / totalGrossBig);
      const remainder = numerator % totalGrossBig;
      return { index, base, remainder, maxCap: line.lineSubtotalPaise };
    });

    let allocated = shares.reduce((sum, s) => sum + s.base, 0);
    let remaining = totalDiscountPaise - allocated;

    const sortedByRemainder = [...shares].sort((a, b) => {
      if (b.remainder > a.remainder) return 1;
      if (b.remainder < a.remainder) return -1;
      return a.index - b.index;
    });

    for (const entry of sortedByRemainder) {
      if (remaining <= 0) {
        break;
      }
      if (entry.base < entry.maxCap) {
        entry.base += 1;
        allocated += 1;
        remaining -= 1;
      }
    }

    if (allocated !== totalDiscountPaise) {
      throw new InvoiceException(
        HttpStatus.CONFLICT,
        INVOICE_ERROR_CODES.INVOICE_FINANCIAL_RECONCILIATION_FAILED,
        'Unable to allocate discount across invoice lines deterministically',
      );
    }

    return shares.map((s) => s.base);
  }

  private extractGstFromInclusiveAmount(
    inclusivePaise: number,
    gstRateBps: number,
    supplyType: TaxSupplyType,
  ): {
    taxableValuePaise: number;
    cgstRateBps: number;
    sgstRateBps: number;
    igstRateBps: number;
    cgstAmountPaise: number;
    sgstAmountPaise: number;
    igstAmountPaise: number;
    totalTaxAmountPaise: number;
  } {
    if (gstRateBps === 0 || inclusivePaise === 0) {
      return {
        taxableValuePaise: inclusivePaise,
        cgstRateBps: 0,
        sgstRateBps: 0,
        igstRateBps: 0,
        cgstAmountPaise: 0,
        sgstAmountPaise: 0,
        igstAmountPaise: 0,
        totalTaxAmountPaise: 0,
      };
    }

    const numerator = BigInt(inclusivePaise) * 10000n;
    const denominator = BigInt(10000 + gstRateBps);
    const taxableValuePaise = Number((numerator + denominator / 2n) / denominator);
    const totalTaxAmountPaise = inclusivePaise - taxableValuePaise;

    if (supplyType === TaxSupplyType.INTER_STATE) {
      return {
        taxableValuePaise,
        cgstRateBps: 0,
        sgstRateBps: 0,
        igstRateBps: gstRateBps,
        cgstAmountPaise: 0,
        sgstAmountPaise: 0,
        igstAmountPaise: totalTaxAmountPaise,
        totalTaxAmountPaise,
      };
    }

    const cgstRateBps = Math.floor(gstRateBps / 2);
    const sgstRateBps = gstRateBps - cgstRateBps;
    const cgstAmountPaise = Math.floor(totalTaxAmountPaise / 2);
    const sgstAmountPaise = totalTaxAmountPaise - cgstAmountPaise;

    return {
      taxableValuePaise,
      cgstRateBps,
      sgstRateBps,
      igstRateBps: 0,
      cgstAmountPaise,
      sgstAmountPaise,
      igstAmountPaise: 0,
      totalTaxAmountPaise,
    };
  }

  private calculateDeliveryTax(
    deliveryFeePaise: number,
    policy: DeliveryTaxPolicy,
    configuredRateBps: number | null,
    configuredHsnSac: string | null,
    lines: CalculatedInvoiceLine[],
    supplyType: TaxSupplyType,
  ): {
    deliveryTaxableValuePaise: number;
    deliveryTaxRateBps: number;
    deliveryCgstPaise: number;
    deliverySgstPaise: number;
    deliveryIgstPaise: number;
  } {
    if (deliveryFeePaise <= 0 || policy === DeliveryTaxPolicy.NO_TAX) {
      return {
        deliveryTaxableValuePaise: 0,
        deliveryTaxRateBps: 0,
        deliveryCgstPaise: 0,
        deliverySgstPaise: 0,
        deliveryIgstPaise: 0,
      };
    }

    let rateBps = 0;
    if (policy === DeliveryTaxPolicy.CONFIGURED_RATE) {
      if (configuredRateBps === null || !configuredHsnSac?.trim()) {
        throw new InvoiceException(
          HttpStatus.CONFLICT,
          INVOICE_ERROR_CODES.INVOICE_TAX_CONFIGURATION_MISSING,
          'Delivery charge tax rate and SAC code must be configured when CONFIGURED_RATE policy is enabled',
        );
      }
      rateBps = configuredRateBps;
    } else if (policy === DeliveryTaxPolicy.MAX_LINE_RATE) {
      rateBps = lines.reduce((max, l) => Math.max(max, l.gstRateBps), 0);
    } else if (policy === DeliveryTaxPolicy.HIGHEST_LINE_VALUE_RATE) {
      let highestLine = lines[0]!;
      for (const l of lines) {
        if (l.finalLineAmountPaise > highestLine.finalLineAmountPaise) {
          highestLine = l;
        }
      }
      rateBps = highestLine.gstRateBps;
    }

    const breakdown = this.extractGstFromInclusiveAmount(deliveryFeePaise, rateBps, supplyType);
    return {
      deliveryTaxableValuePaise: breakdown.taxableValuePaise,
      deliveryTaxRateBps: rateBps,
      deliveryCgstPaise: breakdown.cgstAmountPaise,
      deliverySgstPaise: breakdown.sgstAmountPaise,
      deliveryIgstPaise: breakdown.igstAmountPaise,
    };
  }

  private applyRoundingPolicy(
    preRoundingTotalPaise: number,
    policy: InvoiceRoundingPolicy,
  ): { roundingAdjustmentPaise: number; grandTotalPaise: number } {
    if (policy === InvoiceRoundingPolicy.NONE) {
      return {
        roundingAdjustmentPaise: 0,
        grandTotalPaise: preRoundingTotalPaise,
      };
    }

    // NEAREST_RUPEE: half-up to nearest 100 paise
    const remainder = preRoundingTotalPaise % 100;
    const grandTotalPaise =
      remainder >= 50
        ? preRoundingTotalPaise + (100 - remainder)
        : preRoundingTotalPaise - remainder;

    return {
      roundingAdjustmentPaise: grandTotalPaise - preRoundingTotalPaise,
      grandTotalPaise,
    };
  }
}
