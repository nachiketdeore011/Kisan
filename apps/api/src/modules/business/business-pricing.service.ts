import { HttpStatus, Injectable } from '@nestjs/common';
import { ApprovalStatus } from '../../generated/prisma/client';
import { BUSINESS_ERROR_CODES, BusinessException } from './business-errors';

export interface VariantPriceTierRuleInput {
  id: string;
  pricingTierId: string;
  productVariantId: string;
  minQuantity: number;
  maxQuantity: number | null;
  unitPricePaise: number;
  currency: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  isActive: boolean;
  approvalStatus: ApprovalStatus;
}

export interface WholesalePriceResolution {
  pricingSource: 'WHOLESALE_TIER' | 'RETAIL_FALLBACK';
  unitPricePaise: number;
  lineTotalPaise: number;
  currency: string;
  pricingRuleId: string | null;
  minQuantityMatched: number | null;
  maxQuantityMatched: number | null;
}

@Injectable()
export class BusinessPricingService {
  safeMultiplyPaise(unitPricePaise: number, quantity: number): number {
    if (!Number.isInteger(unitPricePaise) || unitPricePaise <= 0) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_PRICING_NOT_AVAILABLE,
        'Resolved unit price must be a positive integer in paise',
      );
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_QUANTITY_INVALID,
        'Order quantity must be a positive integer',
      );
    }

    const totalBigInt = BigInt(unitPricePaise) * BigInt(quantity);
    if (totalBigInt > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_QUANTITY_INVALID,
        'Calculated line total exceeds safe integer monetary bounds',
      );
    }

    return Number(totalBigInt);
  }

  isEffectiveAt(effectiveFrom: Date, effectiveTo: Date | null, now: Date): boolean {
    const nowMs = now.getTime();
    if (effectiveFrom.getTime() > nowMs) {
      return false;
    }
    if (effectiveTo !== null && effectiveTo.getTime() <= nowMs) {
      return false;
    }
    return true;
  }

  assertValidQuantityAndDates(params: {
    minQuantity: number;
    maxQuantity: number | null;
    effectiveFrom: Date;
    effectiveTo: Date | null;
    unitPricePaise: number;
  }): void {
    if (!Number.isInteger(params.minQuantity) || params.minQuantity < 1) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'minQuantity must be an integer >= 1',
      );
    }
    if (
      params.maxQuantity !== null &&
      (!Number.isInteger(params.maxQuantity) || params.maxQuantity < params.minQuantity)
    ) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'maxQuantity must be greater than or equal to minQuantity',
      );
    }
    if (!Number.isInteger(params.unitPricePaise) || params.unitPricePaise <= 0) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'unitPricePaise must be a positive integer in paise',
      );
    }
    if (
      params.effectiveTo !== null &&
      params.effectiveTo.getTime() <= params.effectiveFrom.getTime()
    ) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'effectiveTo must be strictly after effectiveFrom',
      );
    }
  }

  rulesOverlap(
    a: {
      minQuantity: number;
      maxQuantity: number | null;
      effectiveFrom: Date;
      effectiveTo: Date | null;
    },
    b: {
      minQuantity: number;
      maxQuantity: number | null;
      effectiveFrom: Date;
      effectiveTo: Date | null;
    },
  ): boolean {
    const aMaxQty = a.maxQuantity ?? Number.POSITIVE_INFINITY;
    const bMaxQty = b.maxQuantity ?? Number.POSITIVE_INFINITY;
    const qtyOverlap = a.minQuantity <= bMaxQty && b.minQuantity <= aMaxQty;
    if (!qtyOverlap) {
      return false;
    }

    const aEndMs = a.effectiveTo ? a.effectiveTo.getTime() : Number.POSITIVE_INFINITY;
    const bEndMs = b.effectiveTo ? b.effectiveTo.getTime() : Number.POSITIVE_INFINITY;
    const timeOverlap = a.effectiveFrom.getTime() < bEndMs && b.effectiveFrom.getTime() < aEndMs;
    return timeOverlap;
  }

  assertNoOverlappingRules(
    candidate: {
      id?: string;
      minQuantity: number;
      maxQuantity: number | null;
      effectiveFrom: Date;
      effectiveTo: Date | null;
    },
    existingRules: Array<{
      id: string;
      minQuantity: number;
      maxQuantity: number | null;
      effectiveFrom: Date;
      effectiveTo: Date | null;
      isActive: boolean;
      approvalStatus: ApprovalStatus;
    }>,
    statusesToCheck: ReadonlyArray<ApprovalStatus> = [
      ApprovalStatus.APPROVED,
      ApprovalStatus.PENDING,
    ],
  ): void {
    for (const rule of existingRules) {
      if (candidate.id && rule.id === candidate.id) {
        continue;
      }
      if (!rule.isActive || !statusesToCheck.includes(rule.approvalStatus)) {
        continue;
      }
      if (this.rulesOverlap(candidate, rule)) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_PRICING_CONFLICT,
          `Wholesale pricing quantity range [${candidate.minQuantity}, ${candidate.maxQuantity ?? '∞'}] overlaps with existing ${rule.approvalStatus.toLowerCase()} rule [${rule.minQuantity}, ${rule.maxQuantity ?? '∞'}]`,
        );
      }
    }
  }

  resolveVariantPriceForQuantity(params: {
    quantity: number;
    rules: VariantPriceTierRuleInput[];
    now: Date;
    tierIsActiveAndEffective: boolean;
    retailUnitPricePaise: number;
    currency: string;
    allowRetailFallback: boolean;
    minOrderQuantity?: number;
    maxOrderQuantity?: number | null;
  }): WholesalePriceResolution {
    if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_QUANTITY_INVALID,
        'Purchase quantity must be a positive integer',
      );
    }

    if (params.minOrderQuantity !== undefined && params.quantity < params.minOrderQuantity) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_QUANTITY_INVALID,
        `Requested quantity ${params.quantity} is below minimum order quantity ${params.minOrderQuantity}`,
      );
    }

    if (
      params.maxOrderQuantity !== undefined &&
      params.maxOrderQuantity !== null &&
      params.quantity > params.maxOrderQuantity
    ) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_QUANTITY_INVALID,
        `Requested quantity ${params.quantity} exceeds maximum permitted quantity ${params.maxOrderQuantity}`,
      );
    }

    const activeEffectiveMatches = params.tierIsActiveAndEffective
      ? params.rules.filter(
          (r) =>
            r.isActive &&
            r.approvalStatus === ApprovalStatus.APPROVED &&
            this.isEffectiveAt(r.effectiveFrom, r.effectiveTo, params.now) &&
            params.quantity >= r.minQuantity &&
            (r.maxQuantity === null || params.quantity <= r.maxQuantity),
        )
      : [];

    if (activeEffectiveMatches.length > 1) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_PRICING_CONFLICT,
        'Multiple overlapping wholesale pricing rules match this variant and quantity',
      );
    }

    if (activeEffectiveMatches.length === 1) {
      const matched = activeEffectiveMatches[0]!;
      return {
        pricingSource: 'WHOLESALE_TIER',
        unitPricePaise: matched.unitPricePaise,
        lineTotalPaise: this.safeMultiplyPaise(matched.unitPricePaise, params.quantity),
        currency: matched.currency,
        pricingRuleId: matched.id,
        minQuantityMatched: matched.minQuantity,
        maxQuantityMatched: matched.maxQuantity,
      };
    }

    if (params.allowRetailFallback) {
      return {
        pricingSource: 'RETAIL_FALLBACK',
        unitPricePaise: params.retailUnitPricePaise,
        lineTotalPaise: this.safeMultiplyPaise(params.retailUnitPricePaise, params.quantity),
        currency: params.currency,
        pricingRuleId: null,
        minQuantityMatched: null,
        maxQuantityMatched: null,
      };
    }

    throw new BusinessException(
      HttpStatus.CONFLICT,
      BUSINESS_ERROR_CODES.BUSINESS_PRICING_NOT_AVAILABLE,
      'No approved wholesale pricing rule is available for this product variant and quantity',
    );
  }
}
