import { HttpStatus, Injectable } from '@nestjs/common';
import { FulfilmentExecutionType, PackageUnit, type Prisma } from '../../generated/prisma/client';
import { FULFILMENT_ERROR_CODES, FulfilmentException } from './fulfilment-errors';

export interface PricingOrderItemInput {
  id: string;
  skuSnapshot: string;
  quantity: number;
  productSnapshot: Prisma.JsonValue;
  productVariant: {
    packageQuantity: number;
    packageUnit: PackageUnit;
    weightGrams: number | null;
  } | null;
}

export interface DistanceBandRule {
  upToKm: number;
  chargePaise: number;
}

export interface WeightBandRule {
  upToGrams: number;
  additionalChargePaise: number;
}

export interface DeliveryPricingRuleInput {
  id: string;
  ruleName: string;
  deliveryZone: string;
  baseChargePaise: number;
  baseDistanceKm: Prisma.Decimal | number | string;
  additionalDistanceKmStep: Prisma.Decimal | number | string;
  additionalDistanceChargePaise: number;
  baseWeightGrams: number;
  additionalWeightGramsStep: number;
  additionalWeightChargePaise: number;
  minChargePaise: number;
  maxChargePaise: number;
  distanceBands: Prisma.JsonValue | null;
  weightBands: Prisma.JsonValue | null;
}

export interface CalculatedDeliveryPricing {
  deliveryChargePaise: number;
  totalWeightGrams: number;
  distanceKm: number;
  pricingRuleId: string | null;
  snapshot: Prisma.InputJsonValue;
}

@Injectable()
export class FulfilmentPricingService {
  resolveOrderWeightGrams(items: PricingOrderItemInput[]): number {
    if (items.length === 0) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
        'Order contains no line items for fulfilment calculation',
      );
    }

    let totalWeightGrams = 0;

    for (const item of items) {
      const unitWeightGrams = this.resolveItemUnitWeightGrams(item);
      totalWeightGrams += unitWeightGrams * item.quantity;
    }

    if (totalWeightGrams <= 0) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
        'Calculated order weight must be positive',
      );
    }

    return totalWeightGrams;
  }

  private resolveItemUnitWeightGrams(item: PricingOrderItemInput): number {
    const variant = item.productVariant;
    if (
      variant?.weightGrams !== null &&
      variant?.weightGrams !== undefined &&
      variant.weightGrams > 0
    ) {
      return variant.weightGrams;
    }

    if (variant?.packageUnit === PackageUnit.G && variant.packageQuantity > 0) {
      return variant.packageQuantity;
    }

    if (variant?.packageUnit === PackageUnit.KG && variant.packageQuantity > 0) {
      return variant.packageQuantity * 1000;
    }

    if (
      item.productSnapshot &&
      typeof item.productSnapshot === 'object' &&
      !Array.isArray(item.productSnapshot)
    ) {
      const snapWeight = (item.productSnapshot as Record<string, unknown>).weightGrams;
      if (typeof snapWeight === 'number' && Number.isInteger(snapWeight) && snapWeight > 0) {
        return snapWeight;
      }
    }

    throw new FulfilmentException(
      HttpStatus.CONFLICT,
      FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
      `Verified product weight in grams is missing for SKU ${item.skuSnapshot}`,
      [
        {
          field: 'weightGrams',
          code: 'WEIGHT_CONFIGURATION_MISSING',
          message: `Configure weightGrams for SKU ${item.skuSnapshot} before calculating delivery charges`,
        },
      ],
    );
  }

  calculateCharge(params: {
    fulfilmentType: FulfilmentExecutionType;
    items: PricingOrderItemInput[];
    distanceKm: Prisma.Decimal | number | string | null;
    pricingRule: DeliveryPricingRuleInput | null;
    postalCode?: string;
    deliveryZone?: string;
  }): CalculatedDeliveryPricing {
    const totalWeightGrams = this.resolveOrderWeightGrams(params.items);

    if (params.fulfilmentType === FulfilmentExecutionType.STORE_PICKUP) {
      return {
        deliveryChargePaise: 0,
        totalWeightGrams,
        distanceKm: 0,
        pricingRuleId: null,
        snapshot: {
          fulfilmentType: FulfilmentExecutionType.STORE_PICKUP,
          totalWeightGrams,
          distanceKm: 0,
          deliveryChargePaise: 0,
        },
      };
    }

    if (params.distanceKm === null || params.distanceKm === undefined) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
        `Trusted distance configuration is missing for postal code ${params.postalCode ?? 'unknown'}`,
      );
    }

    const numericDistanceKm = Number(params.distanceKm);
    if (!Number.isFinite(numericDistanceKm) || numericDistanceKm < 0) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
        'Configured serviceability distance is invalid',
      );
    }

    if (!params.pricingRule) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
        `Active delivery pricing rule is missing for zone ${params.deliveryZone ?? 'unknown'}`,
      );
    }

    const rule = params.pricingRule;
    const distanceMilliKm = Math.round(numericDistanceKm * 1000);
    const baseDistanceMilliKm = Math.round(Number(rule.baseDistanceKm) * 1000);
    const stepDistanceMilliKm = Math.round(Number(rule.additionalDistanceKmStep) * 1000);

    if (stepDistanceMilliKm <= 0 || rule.additionalWeightGramsStep <= 0) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
        'Pricing rule distance or weight step must be positive',
      );
    }

    // Distance component in integer paise
    let distanceChargePaise: number | null = null;
    const parsedDistBands = this.parseDistanceBands(rule.distanceBands);
    if (parsedDistBands.length > 0) {
      for (const band of parsedDistBands) {
        if (distanceMilliKm <= Math.round(band.upToKm * 1000)) {
          distanceChargePaise = band.chargePaise;
          break;
        }
      }
    }

    if (distanceChargePaise === null) {
      const excessMilliKm = Math.max(0, distanceMilliKm - baseDistanceMilliKm);
      const distanceSteps =
        excessMilliKm === 0 ? 0 : Math.ceil(excessMilliKm / stepDistanceMilliKm);
      distanceChargePaise =
        rule.baseChargePaise + distanceSteps * rule.additionalDistanceChargePaise;
    }

    // Weight component in integer paise
    let weightChargePaise: number | null = null;
    const parsedWeightBands = this.parseWeightBands(rule.weightBands);
    if (parsedWeightBands.length > 0) {
      for (const band of parsedWeightBands) {
        if (totalWeightGrams <= band.upToGrams) {
          weightChargePaise = band.additionalChargePaise;
          break;
        }
      }
    }

    if (weightChargePaise === null) {
      const excessGrams = Math.max(0, totalWeightGrams - rule.baseWeightGrams);
      const weightSteps =
        excessGrams === 0 ? 0 : Math.ceil(excessGrams / rule.additionalWeightGramsStep);
      weightChargePaise = weightSteps * rule.additionalWeightChargePaise;
    }

    const unclampedTotalPaise = distanceChargePaise + weightChargePaise;
    const deliveryChargePaise = Math.min(
      rule.maxChargePaise,
      Math.max(rule.minChargePaise, unclampedTotalPaise),
    );

    return {
      deliveryChargePaise,
      totalWeightGrams,
      distanceKm: numericDistanceKm,
      pricingRuleId: rule.id,
      snapshot: {
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        pricingRuleId: rule.id,
        ruleName: rule.ruleName,
        deliveryZone: rule.deliveryZone,
        postalCode: params.postalCode ?? null,
        distanceKm: numericDistanceKm,
        totalWeightGrams,
        distanceChargePaise,
        weightChargePaise,
        unclampedTotalPaise,
        minChargePaise: rule.minChargePaise,
        maxChargePaise: rule.maxChargePaise,
        deliveryChargePaise,
        currency: 'INR',
      },
    };
  }

  private parseDistanceBands(raw: Prisma.JsonValue | null): DistanceBandRule[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    const valid: DistanceBandRule[] = [];
    for (const item of raw) {
      if (
        item &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        typeof (item as Record<string, unknown>).upToKm === 'number' &&
        typeof (item as Record<string, unknown>).chargePaise === 'number'
      ) {
        valid.push({
          upToKm: (item as Record<string, unknown>).upToKm as number,
          chargePaise: Math.trunc((item as Record<string, unknown>).chargePaise as number),
        });
      }
    }
    return valid.sort((a, b) => a.upToKm - b.upToKm);
  }

  private parseWeightBands(raw: Prisma.JsonValue | null): WeightBandRule[] {
    if (!Array.isArray(raw)) {
      return [];
    }
    const valid: WeightBandRule[] = [];
    for (const item of raw) {
      if (
        item &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        typeof (item as Record<string, unknown>).upToGrams === 'number' &&
        typeof (item as Record<string, unknown>).additionalChargePaise === 'number'
      ) {
        valid.push({
          upToGrams: Math.trunc((item as Record<string, unknown>).upToGrams as number),
          additionalChargePaise: Math.trunc(
            (item as Record<string, unknown>).additionalChargePaise as number,
          ),
        });
      }
    }
    return valid.sort((a, b) => a.upToGrams - b.upToGrams);
  }
}
