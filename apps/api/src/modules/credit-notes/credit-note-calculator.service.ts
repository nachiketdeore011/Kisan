import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CreditNoteType,
  InvoiceRoundingPolicy,
  TaxSupplyType,
} from '../../generated/prisma/client';
import { CREDIT_NOTE_ERROR_CODES, CreditNoteException } from './credit-note-errors';

export interface CreditNoteInvoiceLineSnapshot {
  id: string;
  lineNumber: number;
  productNameSnapshot: string;
  skuSnapshot: string;
  hsnSacSnapshot: string;
  quantity: number;
  taxableValuePaise: number;
  gstRateBps: number;
  cgstAmountPaise: number;
  sgstAmountPaise: number;
  igstAmountPaise: number;
  totalTaxAmountPaise: number;
  finalLineAmountPaise: number;
}

export interface CreditNoteLineCumulativeUsage {
  creditedQuantity: number;
  creditedTaxableValuePaise: number;
  cgstAdjustmentPaise: number;
  sgstAdjustmentPaise: number;
  igstAdjustmentPaise: number;
  finalCreditedAmountPaise: number;
}

export interface CreditNoteAllocationRequestItem {
  invoiceLineId: string;
  creditedQuantity?: number;
  amountPaise?: number;
}

export interface CreditNoteCalculationInput {
  creditNoteType: CreditNoteType;
  supplyType: TaxSupplyType;
  roundingPolicy: InvoiceRoundingPolicy;
  originalInvoiceGrandTotalPaise: number;
  originalInvoiceTaxableValuePaise: number;
  originalInvoiceDeliveryChargePaise: number;
  originalInvoiceDeliveryTaxablePaise: number;
  originalInvoiceDeliveryTaxRateBps: number;
  originalInvoiceDeliveryCgstPaise: number;
  originalInvoiceDeliverySgstPaise: number;
  originalInvoiceDeliveryIgstPaise: number;
  refundAmountPaise: number;
  alreadyAllocatedRefundPaise: number;
  alreadyCreditedInvoiceTotalPaise: number;
  alreadyCreditedDeliveryPaise: number;
  invoiceLines: CreditNoteInvoiceLineSnapshot[];
  existingLineUsageByLineId: Map<string, CreditNoteLineCumulativeUsage>;
  allocations: CreditNoteAllocationRequestItem[];
  deliveryAdjustmentPaise?: number;
  otherAdjustmentsPaise?: number;
}

export interface CalculatedCreditNoteLine {
  lineNumber: number;
  invoiceLineId: string | null;
  isDeliveryAdjustment: boolean;
  productNameSnapshot: string;
  skuSnapshot: string;
  hsnSacSnapshot: string;
  originalQuantity: number;
  creditedQuantity: number | null;
  originalTaxableValuePaise: number;
  creditedTaxableValuePaise: number;
  originalGstRateBps: number;
  cgstAdjustmentPaise: number;
  sgstAdjustmentPaise: number;
  igstAdjustmentPaise: number;
  totalTaxAdjustmentPaise: number;
  finalCreditedLineAmountPaise: number;
}

export interface CreditNoteCalculationResult {
  lines: CalculatedCreditNoteLine[];
  originalTaxableValuePaise: number;
  creditedTaxableValuePaise: number;
  cgstAdjustmentPaise: number;
  sgstAdjustmentPaise: number;
  igstAdjustmentPaise: number;
  totalTaxAdjustmentPaise: number;
  deliveryAdjustmentPaise: number;
  deliveryTaxableAdjustmentPaise: number;
  deliveryCgstAdjustmentPaise: number;
  deliverySgstAdjustmentPaise: number;
  deliveryIgstAdjustmentPaise: number;
  otherAdjustmentsPaise: number;
  roundingAdjustmentPaise: number;
  totalCreditNoteAmountPaise: number;
}

@Injectable()
export class CreditNoteCalculatorService {
  calculate(input: CreditNoteCalculationInput): CreditNoteCalculationResult {
    const deliveryAdj = input.deliveryAdjustmentPaise ?? 0;
    const otherAdj = input.otherAdjustmentsPaise ?? 0;

    if (
      (!input.allocations || input.allocations.length === 0) &&
      deliveryAdj <= 0 &&
      otherAdj <= 0
    ) {
      throw new CreditNoteException(
        HttpStatus.CONFLICT,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_REQUIRED,
        'Explicit invoice line or eligible charge allocations are required before preparing a credit note',
      );
    }

    const lineById = new Map(input.invoiceLines.map((l) => [l.id, l]));
    const seenLineIds = new Set<string>();
    const calculatedLines: CalculatedCreditNoteLine[] = [];

    let lineTaxableSum = 0;
    let lineCgstSum = 0;
    let lineSgstSum = 0;
    let lineIgstSum = 0;
    let lineTotalSum = 0;

    for (let i = 0; i < input.allocations.length; i += 1) {
      const alloc = input.allocations[i]!;
      if (seenLineIds.has(alloc.invoiceLineId)) {
        throw new CreditNoteException(
          HttpStatus.BAD_REQUEST,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
          'Duplicate invoiceLineId in allocations',
          [
            {
              field: `allocations.${i}.invoiceLineId`,
              code: 'DUPLICATE_ALLOCATION',
              message: 'Each invoice line may appear at most once per credit note',
            },
          ],
        );
      }
      seenLineIds.add(alloc.invoiceLineId);

      const invLine = lineById.get(alloc.invoiceLineId);
      if (!invLine) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_REQUIRED,
          'Allocation references an invoice line that does not belong to the original invoice',
          [
            {
              field: `allocations.${i}.invoiceLineId`,
              code: 'INVALID_INVOICE_LINE',
              message: 'Invoice line does not belong to the original invoice',
            },
          ],
        );
      }

      const used = input.existingLineUsageByLineId.get(invLine.id) ?? {
        creditedQuantity: 0,
        creditedTaxableValuePaise: 0,
        cgstAdjustmentPaise: 0,
        sgstAdjustmentPaise: 0,
        igstAdjustmentPaise: 0,
        finalCreditedAmountPaise: 0,
      };

      const remainingQty = invLine.quantity - used.creditedQuantity;
      const remainingAmount = invLine.finalLineAmountPaise - used.finalCreditedAmountPaise;
      const remainingTaxable = invLine.taxableValuePaise - used.creditedTaxableValuePaise;
      const remainingCgst = invLine.cgstAmountPaise - used.cgstAdjustmentPaise;
      const remainingSgst = invLine.sgstAmountPaise - used.sgstAdjustmentPaise;
      const remainingIgst = invLine.igstAmountPaise - used.igstAdjustmentPaise;

      if (alloc.creditedQuantity !== undefined) {
        if (!Number.isInteger(alloc.creditedQuantity) || alloc.creditedQuantity <= 0) {
          throw new CreditNoteException(
            HttpStatus.BAD_REQUEST,
            CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
            'creditedQuantity must be a positive integer',
          );
        }
        if (alloc.creditedQuantity > remainingQty) {
          throw new CreditNoteException(
            HttpStatus.CONFLICT,
            CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_EXCEEDED,
            `Credited quantity (${alloc.creditedQuantity}) exceeds remaining eligible invoice quantity (${remainingQty})`,
          );
        }
      }

      let lineAmountPaise: number;
      if (alloc.amountPaise !== undefined) {
        if (!Number.isInteger(alloc.amountPaise) || alloc.amountPaise <= 0) {
          throw new CreditNoteException(
            HttpStatus.BAD_REQUEST,
            CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
            'Allocation amountPaise must be a positive integer',
          );
        }
        lineAmountPaise = alloc.amountPaise;
      } else if (alloc.creditedQuantity !== undefined) {
        if (alloc.creditedQuantity === remainingQty) {
          lineAmountPaise = remainingAmount;
        } else {
          lineAmountPaise = Number(
            (BigInt(invLine.finalLineAmountPaise) * BigInt(alloc.creditedQuantity)) /
              BigInt(invLine.quantity),
          );
        }
      } else {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_REQUIRED,
          'Each allocation must specify either creditedQuantity or amountPaise',
        );
      }

      if (lineAmountPaise <= 0 || lineAmountPaise > remainingAmount) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_EXCEEDED,
          `Allocated amount (${lineAmountPaise}) exceeds remaining eligible invoice line amount (${remainingAmount})`,
        );
      }

      let creditedTaxableValuePaise: number;
      let cgstAdjustmentPaise = 0;
      let sgstAdjustmentPaise = 0;
      let igstAdjustmentPaise = 0;

      if (input.creditNoteType === CreditNoteType.COMMERCIAL) {
        creditedTaxableValuePaise = lineAmountPaise;
      } else {
        if (lineAmountPaise === remainingAmount) {
          // Exact remaining balance snap guarantees cumulative partial credits reconcile to original snapshot
          creditedTaxableValuePaise = remainingTaxable;
          cgstAdjustmentPaise = remainingCgst;
          sgstAdjustmentPaise = remainingSgst;
          igstAdjustmentPaise = remainingIgst;
        } else {
          const extracted = this.extractGstUsingOriginalSnapshot(
            lineAmountPaise,
            invLine.gstRateBps,
            input.supplyType,
          );
          creditedTaxableValuePaise = extracted.taxableValuePaise;
          cgstAdjustmentPaise = extracted.cgstPaise;
          sgstAdjustmentPaise = extracted.sgstPaise;
          igstAdjustmentPaise = extracted.igstPaise;

          if (
            creditedTaxableValuePaise > remainingTaxable ||
            cgstAdjustmentPaise > remainingCgst ||
            sgstAdjustmentPaise > remainingSgst ||
            igstAdjustmentPaise > remainingIgst
          ) {
            throw new CreditNoteException(
              HttpStatus.CONFLICT,
              CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_TAX_RECONCILIATION_FAILED,
              'Calculated tax adjustment exceeds remaining eligible original invoice tax',
            );
          }
        }
      }

      const totalTaxAdjustmentPaise =
        cgstAdjustmentPaise + sgstAdjustmentPaise + igstAdjustmentPaise;

      if (creditedTaxableValuePaise + totalTaxAdjustmentPaise !== lineAmountPaise) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_TAX_RECONCILIATION_FAILED,
          'Credit note line taxable value plus tax adjustment does not reconcile with line amount',
        );
      }

      lineTaxableSum += creditedTaxableValuePaise;
      lineCgstSum += cgstAdjustmentPaise;
      lineSgstSum += sgstAdjustmentPaise;
      lineIgstSum += igstAdjustmentPaise;
      lineTotalSum += lineAmountPaise;

      calculatedLines.push({
        lineNumber: i + 1,
        invoiceLineId: invLine.id,
        isDeliveryAdjustment: false,
        productNameSnapshot: invLine.productNameSnapshot,
        skuSnapshot: invLine.skuSnapshot,
        hsnSacSnapshot: invLine.hsnSacSnapshot,
        originalQuantity: invLine.quantity,
        creditedQuantity: alloc.creditedQuantity ?? null,
        originalTaxableValuePaise: invLine.taxableValuePaise,
        creditedTaxableValuePaise,
        originalGstRateBps: invLine.gstRateBps,
        cgstAdjustmentPaise,
        sgstAdjustmentPaise,
        igstAdjustmentPaise,
        totalTaxAdjustmentPaise,
        finalCreditedLineAmountPaise: lineAmountPaise,
      });
    }

    // Delivery Adjustment Validation & Calculation
    let deliveryTaxableAdjustmentPaise = 0;
    let deliveryCgstAdjustmentPaise = 0;
    let deliverySgstAdjustmentPaise = 0;
    let deliveryIgstAdjustmentPaise = 0;

    if (deliveryAdj < 0 || !Number.isInteger(deliveryAdj)) {
      throw new CreditNoteException(
        HttpStatus.BAD_REQUEST,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
        'deliveryAdjustmentPaise must be a non-negative integer',
      );
    }

    if (deliveryAdj > 0) {
      const remainingDelivery =
        input.originalInvoiceDeliveryChargePaise - input.alreadyCreditedDeliveryPaise;
      if (input.originalInvoiceDeliveryChargePaise <= 0 || deliveryAdj > remainingDelivery) {
        throw new CreditNoteException(
          HttpStatus.CONFLICT,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_EXCEEDED,
          'Delivery adjustment exceeds remaining eligible delivery charge on original invoice',
        );
      }

      if (
        input.creditNoteType === CreditNoteType.GST &&
        input.originalInvoiceDeliveryTaxRateBps > 0
      ) {
        if (deliveryAdj === remainingDelivery && input.alreadyCreditedDeliveryPaise === 0) {
          deliveryTaxableAdjustmentPaise = input.originalInvoiceDeliveryTaxablePaise;
          deliveryCgstAdjustmentPaise = input.originalInvoiceDeliveryCgstPaise;
          deliverySgstAdjustmentPaise = input.originalInvoiceDeliverySgstPaise;
          deliveryIgstAdjustmentPaise = input.originalInvoiceDeliveryIgstPaise;
        } else {
          const extractedDelivery = this.extractGstUsingOriginalSnapshot(
            deliveryAdj,
            input.originalInvoiceDeliveryTaxRateBps,
            input.supplyType,
          );
          deliveryTaxableAdjustmentPaise = extractedDelivery.taxableValuePaise;
          deliveryCgstAdjustmentPaise = extractedDelivery.cgstPaise;
          deliverySgstAdjustmentPaise = extractedDelivery.sgstPaise;
          deliveryIgstAdjustmentPaise = extractedDelivery.igstPaise;
        }
      } else if (input.creditNoteType === CreditNoteType.COMMERCIAL) {
        deliveryTaxableAdjustmentPaise = deliveryAdj;
      }
    }

    if (otherAdj < 0 || !Number.isInteger(otherAdj)) {
      throw new CreditNoteException(
        HttpStatus.BAD_REQUEST,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
        'otherAdjustmentsPaise must be a non-negative integer',
      );
    }

    const creditedTaxableValuePaise = lineTaxableSum + deliveryTaxableAdjustmentPaise;
    const cgstAdjustmentPaise = lineCgstSum + deliveryCgstAdjustmentPaise;
    const sgstAdjustmentPaise = lineSgstSum + deliverySgstAdjustmentPaise;
    const igstAdjustmentPaise = lineIgstSum + deliveryIgstAdjustmentPaise;
    const totalTaxAdjustmentPaise = cgstAdjustmentPaise + sgstAdjustmentPaise + igstAdjustmentPaise;

    const preRoundingTotal = lineTotalSum + deliveryAdj + otherAdj;
    if (preRoundingTotal <= 0) {
      throw new CreditNoteException(
        HttpStatus.CONFLICT,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_REQUIRED,
        'Total credit note value must be greater than zero',
      );
    }

    const roundingAdjustmentPaise =
      input.roundingPolicy === InvoiceRoundingPolicy.NEAREST_RUPEE
        ? this.roundToNearestRupee(preRoundingTotal) - preRoundingTotal
        : 0;
    const totalCreditNoteAmountPaise = preRoundingTotal + roundingAdjustmentPaise;

    const remainingRefundableOnRefund = input.refundAmountPaise - input.alreadyAllocatedRefundPaise;
    if (totalCreditNoteAmountPaise > remainingRefundableOnRefund) {
      throw new CreditNoteException(
        HttpStatus.CONFLICT,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_AMOUNT_EXCEEDS_REFUND,
        `Total credit note amount (${totalCreditNoteAmountPaise}) exceeds remaining processed refund balance (${remainingRefundableOnRefund})`,
      );
    }

    const remainingCreditableOnInvoice =
      input.originalInvoiceGrandTotalPaise - input.alreadyCreditedInvoiceTotalPaise;
    if (totalCreditNoteAmountPaise > remainingCreditableOnInvoice) {
      throw new CreditNoteException(
        HttpStatus.CONFLICT,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_EXCEEDED,
        `Total credit note amount (${totalCreditNoteAmountPaise}) exceeds remaining creditable invoice balance (${remainingCreditableOnInvoice})`,
      );
    }

    const nonTaxableDelivery =
      input.creditNoteType === CreditNoteType.GST && input.originalInvoiceDeliveryTaxRateBps === 0
        ? deliveryAdj
        : 0;

    if (
      creditedTaxableValuePaise +
        totalTaxAdjustmentPaise +
        nonTaxableDelivery +
        otherAdj +
        roundingAdjustmentPaise !==
      totalCreditNoteAmountPaise
    ) {
      throw new CreditNoteException(
        HttpStatus.CONFLICT,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_TAX_RECONCILIATION_FAILED,
        'Credit note summary totals failed mathematical reconciliation',
      );
    }

    return {
      lines: calculatedLines,
      originalTaxableValuePaise: input.originalInvoiceTaxableValuePaise,
      creditedTaxableValuePaise,
      cgstAdjustmentPaise,
      sgstAdjustmentPaise,
      igstAdjustmentPaise,
      totalTaxAdjustmentPaise,
      deliveryAdjustmentPaise: deliveryAdj,
      deliveryTaxableAdjustmentPaise,
      deliveryCgstAdjustmentPaise,
      deliverySgstAdjustmentPaise,
      deliveryIgstAdjustmentPaise,
      otherAdjustmentsPaise: otherAdj,
      roundingAdjustmentPaise,
      totalCreditNoteAmountPaise,
    };
  }

  private extractGstUsingOriginalSnapshot(
    inclusivePaise: number,
    gstRateBps: number,
    supplyType: TaxSupplyType,
  ): {
    taxableValuePaise: number;
    cgstPaise: number;
    sgstPaise: number;
    igstPaise: number;
  } {
    if (gstRateBps === 0 || inclusivePaise === 0) {
      return {
        taxableValuePaise: inclusivePaise,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
      };
    }

    const numerator = BigInt(inclusivePaise) * 10000n;
    const denominator = BigInt(10000 + gstRateBps);
    const taxableValuePaise = Number((numerator + denominator / 2n) / denominator);
    const totalTax = inclusivePaise - taxableValuePaise;

    if (supplyType === TaxSupplyType.INTER_STATE) {
      return {
        taxableValuePaise,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: totalTax,
      };
    }

    const cgstPaise = Math.floor(totalTax / 2);
    const sgstPaise = totalTax - cgstPaise;
    return {
      taxableValuePaise,
      cgstPaise,
      sgstPaise,
      igstPaise: 0,
    };
  }

  private roundToNearestRupee(paise: number): number {
    const remainder = paise % 100;
    return remainder >= 50 ? paise + (100 - remainder) : paise - remainder;
  }
}
