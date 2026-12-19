import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ApprovalStatus,
  CouponStatus,
  CouponType,
  PromotionCampaignStatus,
  PromotionCustomerEligibility,
  PromotionDiscountValueType,
  PromotionStackingPolicy,
  PromotionType,
} from '../../generated/prisma/client';
import { PROMOTION_ERROR_CODES, PromotionException } from '../promotions/promotion-errors';

export interface QuantitySlabDefinition {
  minQuantity: number;
  maxQuantity: number | null;
  discountBps?: number | null;
  discountAmountPaise?: number | null;
}

export interface BundleRequiredItem {
  productVariantId: string;
  quantity: number;
}

export interface BundleDefinition {
  requiredItems: BundleRequiredItem[];
  bundleFixedPricePaise?: number | null;
  bundleDiscountBps?: number | null;
}

export interface BogoDefinition {
  buyVariantIds: string[];
  buyQuantity: number;
  getVariantIds: string[];
  getQuantity: number;
  sameProductOnly?: boolean;
  maxRedemptions?: number | null;
  discountBps?: number | null; // defaults to 10000 (100% free)
}

export interface PromotionEvaluationLineInput {
  lineKey: string;
  productId: string;
  productVariantId: string;
  categoryId: string;
  sku: string;
  productName: string;
  variantName: string;
  quantity: number;
  authoritativeUnitPricePaise: number;
  isWholesalePriced: boolean;
  availableStock: number;
}

export interface PromotionRuleInput {
  id: string;
  campaignId: string;
  ruleName: string;
  ruleType: PromotionType;
  discountValueType: PromotionDiscountValueType;
  discountBps: number | null;
  discountAmountPaise: number | null;
  maxDiscountAmountPaise: number | null;
  minOrderValuePaise: number | null;
  minOrderQuantity: number | null;
  maxOrderQuantity: number | null;
  customerEligibility: PromotionCustomerEligibility;
  applicableProductIds: string[];
  applicableVariantIds: string[];
  applicableCategoryIds: string[];
  excludedProductIds: string[];
  excludedVariantIds: string[];
  businessPricingTierId: string | null;
  firstOrderOnly: boolean;
  firstOrderPolicy: string | null;
  customerSegments: string[];
  quantitySlabs: QuantitySlabDefinition[] | null;
  bundleDefinition: BundleDefinition | null;
  bogoDefinition: BogoDefinition | null;
  isActive: boolean;
  approvalStatus: ApprovalStatus;
  priority: number;
}

export interface PromotionCampaignInput {
  id: string;
  campaignCode: string;
  name: string;
  customerDescription: string;
  campaignType: PromotionType;
  status: PromotionCampaignStatus;
  approvalStatus: ApprovalStatus;
  startsAt: Date;
  endsAt: Date;
  customerEligibility: PromotionCustomerEligibility;
  priority: number;
  stackingPolicy: PromotionStackingPolicy;
  stackingGroup: string | null;
  allowWholesaleStacking: boolean;
  isAutomatic: boolean;
  isCustomerVisible: boolean;
  globalUsageLimit: number | null;
  perCustomerUsageLimit: number | null;
  maxTotalDiscountBudgetPaise: number | null;
  totalBudgetConsumedPaise?: number;
  globalUsedCount?: number;
  customerUsedCount?: number;
  rules: PromotionRuleInput[];
}

export interface CouponEvaluationInput {
  id: string;
  code: string;
  description: string | null;
  campaignId: string;
  couponType: CouponType;
  discountValueType: PromotionDiscountValueType;
  discountBps: number | null;
  discountAmountPaise: number | null;
  minOrderValuePaise: number | null;
  maxDiscountAmountPaise: number | null;
  globalUsageLimit: number | null;
  perCustomerUsageLimit: number | null;
  businessSpecificLimit: number | null;
  startsAt: Date;
  endsAt: Date;
  isActive: boolean;
  status: CouponStatus;
  approvalStatus: ApprovalStatus;
  globalUsedCount: number;
  customerUsedCount: number;
  businessUsedCount: number;
  campaign: PromotionCampaignInput;
}

export interface PromotionEvaluationInput {
  now: Date;
  orderChannel: 'B2C' | 'B2B';
  customerId: string;
  businessContext?: {
    businessProfileId: string;
    isApprovedActive: boolean;
    pricingTierId: string | null;
    hasWholesalePricingApplied: boolean;
    customerSegment?: string | null;
  };
  customerSegment?: string | null;
  isFirstOrderEligible: boolean;
  items: PromotionEvaluationLineInput[];
  automaticCampaigns: PromotionCampaignInput[];
  appliedCoupon?: CouponEvaluationInput | null;
  strictCouponValidation?: boolean;
  deliveryFeePaise?: number;
}

export interface AppliedPromotionBreakdown {
  campaignId: string;
  ruleId: string | null;
  couponId: string | null;
  couponCode: string | null;
  promotionType: PromotionType;
  name: string;
  description: string;
  discountAmountPaise: number;
  stackingPolicy: PromotionStackingPolicy;
  stackingGroup: string | null;
  appliedLineKeys: string[];
  bogoFreeItemsGranted: Array<{
    productVariantId: string;
    freeQuantity: number;
    discountPaise: number;
  }>;
}

export interface RejectedPromotionReason {
  campaignId: string;
  couponCode: string | null;
  reasonCode: string;
  reasonMessage: string;
}

export interface EvaluatedPromotionLineResult {
  lineKey: string;
  productId: string;
  productVariantId: string;
  sku: string;
  productName: string;
  variantName: string;
  quantity: number;
  originalUnitPricePaise: number;
  lineSubtotalPaise: number;
  itemDiscountPaise: number;
  orderLevelDiscountAllocationPaise: number;
  totalDiscountPaise: number;
  discountedUnitPricePaise: number;
  finalLineTotalPaise: number;
  appliedPromotionId: string | null;
  appliedCampaignId: string | null;
  appliedCouponId: string | null;
  discountTypeSnapshot: string | null;
  promotionDescriptionSnapshot: string | null;
  isPromotionalFreeItem: boolean;
}

export interface PromotionEvaluationResult {
  eligiblePromotions: Array<{
    campaignId: string;
    name: string;
    description: string;
    campaignType: PromotionType;
  }>;
  appliedPromotions: AppliedPromotionBreakdown[];
  rejectedPromotions: RejectedPromotionReason[];
  lines: EvaluatedPromotionLineResult[];
  originalSubtotalPaise: number;
  itemDiscountPaise: number;
  orderDiscountPaise: number;
  totalDiscountPaise: number;
  discountedSubtotalPaise: number;
  deliveryFeePaise: number;
  estimatedPayablePaise: number;
  totalSavingsPaise: number;
  appliedCouponCode: string | null;
  appliedCouponId: string | null;
}

@Injectable()
export class PromotionEngineService {
  normalizeCouponCode(rawCode: string, caseSensitive = false): string {
    const trimmed = rawCode.trim();
    return caseSensitive ? trimmed : trimmed.toUpperCase();
  }

  validateQuantitySlabs(slabs: QuantitySlabDefinition[]): void {
    const sorted = [...slabs].sort((a, b) => a.minQuantity - b.minQuantity);
    for (let i = 0; i < sorted.length; i++) {
      const curr = sorted[i]!;
      if (curr.minQuantity < 1) {
        throw new PromotionException(
          HttpStatus.BAD_REQUEST,
          PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
          'Quantity slab minQuantity must be at least 1',
        );
      }
      if (curr.maxQuantity !== null && curr.maxQuantity < curr.minQuantity) {
        throw new PromotionException(
          HttpStatus.BAD_REQUEST,
          PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
          'Quantity slab maxQuantity cannot be less than minQuantity',
        );
      }
      if ((curr.discountBps ?? 0) <= 0 && (curr.discountAmountPaise ?? 0) <= 0) {
        throw new PromotionException(
          HttpStatus.BAD_REQUEST,
          PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
          'Each quantity slab must specify positive discountBps or discountAmountPaise',
        );
      }
      if (i > 0) {
        const prev = sorted[i - 1]!;
        if (prev.maxQuantity === null || curr.minQuantity <= prev.maxQuantity) {
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.PROMOTION_STACKING_NOT_ALLOWED,
            'Quantity discount slabs must not overlap',
          );
        }
      }
    }
  }

  evaluate(input: PromotionEvaluationInput): PromotionEvaluationResult {
    const nowMs = input.now.getTime();
    const deliveryFeePaise = input.deliveryFeePaise ?? 0;

    // Step 1: Initialize mutable working line state from authoritative server prices
    const workingLines = input.items.map((item) => {
      const lineSubtotalPaise = this.safeMultiplyPaise(
        item.authoritativeUnitPricePaise,
        item.quantity,
      );
      return {
        ...item,
        lineSubtotalPaise,
        itemDiscountPaise: 0,
        orderLevelDiscountAllocationPaise: 0,
        remainingPaise: lineSubtotalPaise,
        appliedPromotionId: null as string | null,
        appliedCampaignId: null as string | null,
        appliedCouponId: null as string | null,
        discountTypeSnapshot: null as string | null,
        promotionDescriptionSnapshot: null as string | null,
        isPromotionalFreeItem: false,
      };
    });

    const originalSubtotalPaise = workingLines.reduce((acc, l) => acc + l.lineSubtotalPaise, 0);
    const appliedPromotions: AppliedPromotionBreakdown[] = [];
    const rejectedPromotions: RejectedPromotionReason[] = [];
    const eligiblePromotions: PromotionEvaluationResult['eligiblePromotions'] = [];
    const usedCampaignIds = new Set<string>();
    const usedStackingGroups = new Set<string>();
    let exclusiveApplied = false;

    const sortedAutomatic = [...input.automaticCampaigns]
      .filter((c) => c.isAutomatic)
      .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));

    // Helper: check campaign window, approval, B2C/B2B eligibility & wholesale stacking
    const checkCampaignEligibility = (
      campaign: PromotionCampaignInput,
      isStrictCoupon: boolean,
    ): { ok: true } | { ok: false; code: string; message: string } => {
      if (campaign.approvalStatus !== ApprovalStatus.APPROVED) {
        return {
          ok: false,
          code: PROMOTION_ERROR_CODES.PROMOTION_NOT_APPROVED,
          message: 'This promotion campaign is not approved',
        };
      }
      if (
        campaign.status === PromotionCampaignStatus.PAUSED ||
        campaign.status === PromotionCampaignStatus.CANCELLED ||
        campaign.status === PromotionCampaignStatus.REJECTED ||
        campaign.status === PromotionCampaignStatus.DRAFT ||
        campaign.status === PromotionCampaignStatus.PENDING_APPROVAL
      ) {
        return {
          ok: false,
          code: PROMOTION_ERROR_CODES.PROMOTION_NOT_ACTIVE,
          message: 'This promotion campaign is not currently active',
        };
      }
      if (
        campaign.status === PromotionCampaignStatus.EXPIRED ||
        nowMs > campaign.endsAt.getTime()
      ) {
        return {
          ok: false,
          code: PROMOTION_ERROR_CODES.PROMOTION_EXPIRED,
          message: 'This promotion campaign has expired',
        };
      }
      if (nowMs < campaign.startsAt.getTime()) {
        return {
          ok: false,
          code: PROMOTION_ERROR_CODES.PROMOTION_NOT_ACTIVE,
          message: 'This promotion campaign has not started yet',
        };
      }
      if (
        campaign.customerEligibility !== PromotionCustomerEligibility.BOTH &&
        campaign.customerEligibility !== input.orderChannel
      ) {
        return {
          ok: false,
          code: isStrictCoupon
            ? PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE
            : PROMOTION_ERROR_CODES.PROMOTION_NOT_ACTIVE,
          message: `Promotion is restricted to ${campaign.customerEligibility} orders`,
        };
      }
      if (input.orderChannel === 'B2B') {
        if (!input.businessContext?.isApprovedActive) {
          return {
            ok: false,
            code: PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE,
            message: 'Business account is not approved for B2B promotions',
          };
        }
        const anyWholesale = workingLines.some((l) => l.isWholesalePriced);
        if (anyWholesale && !campaign.allowWholesaleStacking) {
          return {
            ok: false,
            code: PROMOTION_ERROR_CODES.PROMOTION_STACKING_NOT_ALLOWED,
            message: 'This promotion cannot be combined with wholesale tier pricing',
          };
        }
      }
      if (
        campaign.globalUsageLimit !== null &&
        (campaign.globalUsedCount ?? 0) >= campaign.globalUsageLimit
      ) {
        return {
          ok: false,
          code: PROMOTION_ERROR_CODES.COUPON_USAGE_LIMIT_REACHED,
          message: 'Campaign global usage limit has been reached',
        };
      }
      if (
        campaign.perCustomerUsageLimit !== null &&
        (campaign.customerUsedCount ?? 0) >= campaign.perCustomerUsageLimit
      ) {
        return {
          ok: false,
          code: PROMOTION_ERROR_CODES.COUPON_CUSTOMER_LIMIT_REACHED,
          message: 'You have reached the usage limit for this promotion',
        };
      }
      return { ok: true };
    };

    const checkStackingCompatibility = (
      campaign: PromotionCampaignInput,
      isCoupon: boolean,
    ): { ok: true } | { ok: false; reason: string } => {
      if (usedCampaignIds.has(campaign.id)) {
        return { ok: false, reason: 'Campaign discount already applied' };
      }
      if (exclusiveApplied) {
        return {
          ok: false,
          reason: 'An exclusive promotion is already applied to this cart',
        };
      }
      if (appliedPromotions.length > 0) {
        if (campaign.stackingPolicy === PromotionStackingPolicy.EXCLUSIVE) {
          return { ok: false, reason: 'Exclusive promotion cannot be combined with other offers' };
        }
        if (campaign.stackingGroup && usedStackingGroups.has(campaign.stackingGroup)) {
          return {
            ok: false,
            reason: `Another promotion from exclusive group ${campaign.stackingGroup} is already active`,
          };
        }
        if (isCoupon) {
          const allPreviousAllowCoupon = appliedPromotions.every(
            (ap) =>
              ap.stackingPolicy === PromotionStackingPolicy.STACKABLE_WITH_COUPON ||
              ap.stackingPolicy === PromotionStackingPolicy.STACKABLE_ALL ||
              ap.stackingPolicy === PromotionStackingPolicy.STACKABLE_WITH_WHOLESALE,
          );
          if (!allPreviousAllowCoupon) {
            return {
              ok: false,
              reason: 'Applied automatic offer cannot be combined with a coupon code',
            };
          }
        }
      }
      return { ok: true };
    };

    // Deterministic Phases 2-5: Evaluate line/quantity/bundle/BOGO automatic campaigns first
    const evaluateRuleAgainstCart = (
      campaign: PromotionCampaignInput,
      rule: PromotionRuleInput,
      couponOverride?: CouponEvaluationInput,
    ): {
      discountPaise: number;
      lineDiscounts: Map<string, number>;
      isOrderLevel: boolean;
      freeItems: Array<{ productVariantId: string; freeQuantity: number; discountPaise: number }>;
      failureCode?: string;
      failureMessage?: string;
    } => {
      if (
        rule.customerEligibility !== PromotionCustomerEligibility.BOTH &&
        rule.customerEligibility !== input.orderChannel
      ) {
        return {
          discountPaise: 0,
          lineDiscounts: new Map(),
          isOrderLevel: false,
          freeItems: [],
          failureCode: PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE,
          failureMessage: 'Offer does not apply to this order channel',
        };
      }

      if (
        (rule.firstOrderOnly || couponOverride?.couponType === CouponType.FIRST_ORDER) &&
        !input.isFirstOrderEligible
      ) {
        return {
          discountPaise: 0,
          lineDiscounts: new Map(),
          isOrderLevel: false,
          freeItems: [],
          failureCode: PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE,
          failureMessage: 'Offer is valid only on a customer first eligible order',
        };
      }

      if (
        rule.businessPricingTierId &&
        input.businessContext?.pricingTierId !== rule.businessPricingTierId
      ) {
        return {
          discountPaise: 0,
          lineDiscounts: new Map(),
          isOrderLevel: false,
          freeItems: [],
          failureCode: PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE,
          failureMessage: 'Business pricing tier does not match rule requirements',
        };
      }

      if (rule.customerSegments.length > 0) {
        const seg = input.businessContext?.customerSegment ?? input.customerSegment ?? null;
        if (!seg || !rule.customerSegments.includes(seg)) {
          return {
            discountPaise: 0,
            lineDiscounts: new Map(),
            isOrderLevel: false,
            freeItems: [],
            failureCode: PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE,
            failureMessage: 'Customer segment is not eligible for this offer',
          };
        }
      }

      const eligibleLines = workingLines.filter((line) => {
        if (line.remainingPaise <= 0) return false;
        if (rule.excludedVariantIds.includes(line.productVariantId)) return false;
        if (rule.excludedProductIds.includes(line.productId)) return false;
        const hasSpecificScope =
          rule.applicableVariantIds.length > 0 ||
          rule.applicableProductIds.length > 0 ||
          rule.applicableCategoryIds.length > 0;
        if (!hasSpecificScope) return true;
        return (
          rule.applicableVariantIds.includes(line.productVariantId) ||
          rule.applicableProductIds.includes(line.productId) ||
          rule.applicableCategoryIds.includes(line.categoryId)
        );
      });

      if (eligibleLines.length === 0) {
        return {
          discountPaise: 0,
          lineDiscounts: new Map(),
          isOrderLevel: false,
          freeItems: [],
          failureCode: PROMOTION_ERROR_CODES.PROMOTION_PRODUCT_NOT_ELIGIBLE,
          failureMessage: 'None of the items in your cart qualify for this promotion',
        };
      }

      const eligibleRemainingTotal = eligibleLines.reduce((acc, l) => acc + l.remainingPaise, 0);
      const totalCurrentRemainingCart = workingLines.reduce((acc, l) => acc + l.remainingPaise, 0);
      const minOrderValue = couponOverride?.minOrderValuePaise ?? rule.minOrderValuePaise;
      if (minOrderValue !== null && totalCurrentRemainingCart < minOrderValue) {
        return {
          discountPaise: 0,
          lineDiscounts: new Map(),
          isOrderLevel: false,
          freeItems: [],
          failureCode: PROMOTION_ERROR_CODES.COUPON_MINIMUM_ORDER_NOT_MET,
          failureMessage: `Minimum eligible order value of ${minOrderValue} paise is required`,
        };
      }

      const eligibleQty = eligibleLines.reduce((acc, l) => acc + l.quantity, 0);
      if (rule.minOrderQuantity !== null && eligibleQty < rule.minOrderQuantity) {
        return {
          discountPaise: 0,
          lineDiscounts: new Map(),
          isOrderLevel: false,
          freeItems: [],
          failureCode: PROMOTION_ERROR_CODES.PROMOTION_QUANTITY_NOT_MET,
          failureMessage: `Minimum eligible quantity of ${rule.minOrderQuantity} is required`,
        };
      }
      if (rule.maxOrderQuantity !== null && eligibleQty > rule.maxOrderQuantity) {
        return {
          discountPaise: 0,
          lineDiscounts: new Map(),
          isOrderLevel: false,
          freeItems: [],
          failureCode: PROMOTION_ERROR_CODES.PROMOTION_QUANTITY_NOT_MET,
          failureMessage: `Quantity exceeds maximum eligible quantity ${rule.maxOrderQuantity}`,
        };
      }

      // Specific rule engines (Bundle, BOGO, Quantity Slabs, Percentage / Fixed)
      if (rule.ruleType === PromotionType.BUNDLE_DISCOUNT && rule.bundleDefinition) {
        const bundle = rule.bundleDefinition;
        const bundleCounts: number[] = [];
        for (const reqItem of bundle.requiredItems) {
          const line = eligibleLines.find((l) => l.productVariantId === reqItem.productVariantId);
          if (!line || line.quantity < reqItem.quantity || line.availableStock < reqItem.quantity) {
            return {
              discountPaise: 0,
              lineDiscounts: new Map(),
              isOrderLevel: false,
              freeItems: [],
              failureCode: PROMOTION_ERROR_CODES.PROMOTION_QUANTITY_NOT_MET,
              failureMessage: 'Required bundle items or quantities are missing from cart',
            };
          }
          bundleCounts.push(Math.floor(line.quantity / reqItem.quantity));
        }

        const matchedBundles = Math.min(...bundleCounts);
        if (matchedBundles <= 0) {
          return {
            discountPaise: 0,
            lineDiscounts: new Map(),
            isOrderLevel: false,
            freeItems: [],
            failureCode: PROMOTION_ERROR_CODES.PROMOTION_QUANTITY_NOT_MET,
            failureMessage: 'Bundle quantity requirement not met',
          };
        }

        let bundleRawValuePaise = 0;
        const bundleLineMap = new Map<string, number>();
        for (const reqItem of bundle.requiredItems) {
          const line = eligibleLines.find((l) => l.productVariantId === reqItem.productVariantId)!;
          const coveredQty = reqItem.quantity * matchedBundles;
          const coveredValue = Math.min(
            line.remainingPaise,
            this.safeMultiplyPaise(line.authoritativeUnitPricePaise, coveredQty),
          );
          bundleRawValuePaise += coveredValue;
          bundleLineMap.set(line.lineKey, coveredValue);
        }

        let targetDiscount = 0;
        if (bundle.bundleFixedPricePaise !== undefined && bundle.bundleFixedPricePaise !== null) {
          const totalFixedPrice = this.safeMultiplyPaise(
            bundle.bundleFixedPricePaise,
            matchedBundles,
          );
          targetDiscount = Math.max(0, bundleRawValuePaise - totalFixedPrice);
        } else if (bundle.bundleDiscountBps) {
          targetDiscount = Math.floor(
            Number((BigInt(bundleRawValuePaise) * BigInt(bundle.bundleDiscountBps)) / 10000n),
          );
        }

        const maxCap = couponOverride?.maxDiscountAmountPaise ?? rule.maxDiscountAmountPaise;
        if (maxCap !== null && targetDiscount > maxCap) {
          targetDiscount = maxCap;
        }
        targetDiscount = Math.min(targetDiscount, bundleRawValuePaise);

        const allocations = this.allocateProportionalPaise(
          Array.from(bundleLineMap.entries()).map(([lineKey, weight]) => ({ lineKey, weight })),
          targetDiscount,
        );
        return {
          discountPaise: targetDiscount,
          lineDiscounts: allocations,
          isOrderLevel: false,
          freeItems: [],
        };
      }

      if (rule.ruleType === PromotionType.BUY_ONE_GET_ONE && rule.bogoDefinition) {
        const bogo = rule.bogoDefinition;
        const buyLines = eligibleLines.filter(
          (l) => bogo.buyVariantIds.length === 0 || bogo.buyVariantIds.includes(l.productVariantId),
        );
        const totalBuyQty = buyLines.reduce((acc, l) => acc + l.quantity, 0);
        const redemptionsRaw = Math.floor(totalBuyQty / Math.max(1, bogo.buyQuantity));
        const redemptions =
          bogo.maxRedemptions !== undefined && bogo.maxRedemptions !== null
            ? Math.min(redemptionsRaw, bogo.maxRedemptions)
            : redemptionsRaw;

        if (redemptions <= 0) {
          return {
            discountPaise: 0,
            lineDiscounts: new Map(),
            isOrderLevel: false,
            freeItems: [],
            failureCode: PROMOTION_ERROR_CODES.PROMOTION_QUANTITY_NOT_MET,
            failureMessage: `Buy ${bogo.buyQuantity} qualifying item(s) to unlock this offer`,
          };
        }

        const rewardVariantSet = new Set(
          bogo.getVariantIds.length > 0
            ? bogo.getVariantIds
            : buyLines.map((l) => l.productVariantId),
        );

        let rewardLines = workingLines.filter(
          (l) => rewardVariantSet.has(l.productVariantId) && l.remainingPaise > 0,
        );
        if (bogo.sameProductOnly) {
          const buyVariantsPresent = new Set(buyLines.map((l) => l.productVariantId));
          rewardLines = rewardLines.filter((l) => buyVariantsPresent.has(l.productVariantId));
        }

        if (rewardLines.length === 0) {
          return {
            discountPaise: 0,
            lineDiscounts: new Map(),
            isOrderLevel: false,
            freeItems: [],
            failureCode: PROMOTION_ERROR_CODES.PROMOTION_PRODUCT_NOT_ELIGIBLE,
            failureMessage: 'Add the reward item to cart to apply the BOGO offer',
          };
        }

        let remainingFreeUnits = redemptions * Math.max(1, bogo.getQuantity);
        const bogoDiscountBps = bogo.discountBps ?? 10000;
        const lineDiscounts = new Map<string, number>();
        const freeItems: Array<{
          productVariantId: string;
          freeQuantity: number;
          discountPaise: number;
        }> = [];
        let totalBogoDiscount = 0;

        // Sort reward lines ascending by unit price (standard BOGO grants cheapest qualifying units)
        const sortedRewards = [...rewardLines].sort(
          (a, b) => a.authoritativeUnitPricePaise - b.authoritativeUnitPricePaise,
        );
        for (const rl of sortedRewards) {
          if (remainingFreeUnits <= 0) break;
          if (rl.availableStock < rl.quantity) {
            return {
              discountPaise: 0,
              lineDiscounts: new Map(),
              isOrderLevel: false,
              freeItems: [],
              failureCode: PROMOTION_ERROR_CODES.PROMOTION_STOCK_UNAVAILABLE,
              failureMessage: `Insufficient stock for promotional reward item ${rl.sku}`,
            };
          }
          // For same-product BOGO where paid + free are on same line, cap free units strictly to paid pairs
          const maxFreeOnLine = bogo.sameProductOnly
            ? Math.min(
                remainingFreeUnits,
                Math.floor(rl.quantity / (bogo.buyQuantity + bogo.getQuantity)) * bogo.getQuantity,
              )
            : Math.min(remainingFreeUnits, rl.quantity);

          if (maxFreeOnLine <= 0) continue;
          const grossRewardValue = this.safeMultiplyPaise(
            rl.authoritativeUnitPricePaise,
            maxFreeOnLine,
          );
          let lineDisc = Math.floor(
            Number((BigInt(grossRewardValue) * BigInt(bogoDiscountBps)) / 10000n),
          );
          lineDisc = Math.min(lineDisc, rl.remainingPaise);
          if (lineDisc > 0) {
            lineDiscounts.set(rl.lineKey, lineDisc);
            totalBogoDiscount += lineDisc;
            remainingFreeUnits -= maxFreeOnLine;
            freeItems.push({
              productVariantId: rl.productVariantId,
              freeQuantity: maxFreeOnLine,
              discountPaise: lineDisc,
            });
          }
        }

        if (totalBogoDiscount <= 0) {
          return {
            discountPaise: 0,
            lineDiscounts: new Map(),
            isOrderLevel: false,
            freeItems: [],
            failureCode: PROMOTION_ERROR_CODES.PROMOTION_QUANTITY_NOT_MET,
            failureMessage: 'Add qualifying reward quantity to cart to unlock BOGO discount',
          };
        }

        const maxCap = couponOverride?.maxDiscountAmountPaise ?? rule.maxDiscountAmountPaise;
        if (maxCap !== null && totalBogoDiscount > maxCap) {
          const allocations = this.allocateProportionalPaise(
            Array.from(lineDiscounts.entries()).map(([lineKey, weight]) => ({ lineKey, weight })),
            maxCap,
          );
          return {
            discountPaise: maxCap,
            lineDiscounts: allocations,
            isOrderLevel: false,
            freeItems,
          };
        }

        return {
          discountPaise: totalBogoDiscount,
          lineDiscounts,
          isOrderLevel: false,
          freeItems,
        };
      }

      if (rule.ruleType === PromotionType.QUANTITY_BASED_DISCOUNT && rule.quantitySlabs) {
        const matchedSlab = rule.quantitySlabs.find(
          (s) =>
            eligibleQty >= s.minQuantity &&
            (s.maxQuantity === null || eligibleQty <= s.maxQuantity),
        );
        if (!matchedSlab) {
          return {
            discountPaise: 0,
            lineDiscounts: new Map(),
            isOrderLevel: false,
            freeItems: [],
            failureCode: PROMOTION_ERROR_CODES.PROMOTION_QUANTITY_NOT_MET,
            failureMessage: 'Quantity does not match any configured discount threshold',
          };
        }

        let targetDiscount = 0;
        if (matchedSlab.discountBps) {
          targetDiscount = Math.floor(
            Number((BigInt(eligibleRemainingTotal) * BigInt(matchedSlab.discountBps)) / 10000n),
          );
        } else if (matchedSlab.discountAmountPaise) {
          targetDiscount = matchedSlab.discountAmountPaise;
        }
        const maxCap = couponOverride?.maxDiscountAmountPaise ?? rule.maxDiscountAmountPaise;
        if (maxCap !== null && targetDiscount > maxCap) {
          targetDiscount = maxCap;
        }
        targetDiscount = Math.min(targetDiscount, eligibleRemainingTotal);

        const allocations = this.allocateProportionalPaise(
          eligibleLines.map((l) => ({ lineKey: l.lineKey, weight: l.remainingPaise })),
          targetDiscount,
        );
        return {
          discountPaise: targetDiscount,
          lineDiscounts: allocations,
          isOrderLevel: false,
          freeItems: [],
        };
      }

      // Standard Percentage or Fixed Discount (item-level or order-level)
      const valueType = couponOverride?.discountValueType ?? rule.discountValueType;
      const discountBps = couponOverride?.discountBps ?? rule.discountBps;
      const discountAmountPaise = couponOverride?.discountAmountPaise ?? rule.discountAmountPaise;
      const maxCap = couponOverride?.maxDiscountAmountPaise ?? rule.maxDiscountAmountPaise;

      let computed = 0;
      if (valueType === PromotionDiscountValueType.PERCENTAGE && discountBps) {
        computed = Math.floor(
          Number((BigInt(eligibleRemainingTotal) * BigInt(discountBps)) / 10000n),
        );
      } else if (valueType === PromotionDiscountValueType.FIXED_PAISE && discountAmountPaise) {
        computed = discountAmountPaise;
      }

      if (maxCap !== null && computed > maxCap) {
        computed = maxCap;
      }
      computed = Math.min(computed, eligibleRemainingTotal);

      if (computed <= 0) {
        return {
          discountPaise: 0,
          lineDiscounts: new Map(),
          isOrderLevel: false,
          freeItems: [],
          failureCode: PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE,
          failureMessage: 'Discount evaluated to zero for the current cart',
        };
      }

      const isOrderLevel =
        rule.applicableProductIds.length === 0 &&
        rule.applicableVariantIds.length === 0 &&
        rule.applicableCategoryIds.length === 0;

      const allocations = this.allocateProportionalPaise(
        eligibleLines.map((l) => ({ lineKey: l.lineKey, weight: l.remainingPaise })),
        computed,
      );

      return {
        discountPaise: computed,
        lineDiscounts: allocations,
        isOrderLevel,
        freeItems: [],
      };
    };

    const applyEvaluatedResult = (params: {
      campaign: PromotionCampaignInput;
      rule: PromotionRuleInput | null;
      coupon: CouponEvaluationInput | null;
      promotionType: PromotionType;
      description: string;
      result: ReturnType<typeof evaluateRuleAgainstCart>;
    }) => {
      let discountTotal = params.result.discountPaise;
      if (
        params.campaign.maxTotalDiscountBudgetPaise !== null &&
        params.campaign.totalBudgetConsumedPaise !== undefined
      ) {
        const remainingBudget = Math.max(
          0,
          params.campaign.maxTotalDiscountBudgetPaise - params.campaign.totalBudgetConsumedPaise,
        );
        if (remainingBudget <= 0) {
          return false;
        }
        if (discountTotal > remainingBudget) {
          const scaled = this.allocateProportionalPaise(
            Array.from(params.result.lineDiscounts.entries()).map(([lineKey, weight]) => ({
              lineKey,
              weight,
            })),
            remainingBudget,
          );
          params.result.lineDiscounts = scaled;
          discountTotal = remainingBudget;
        }
      }

      const appliedLineKeys: string[] = [];
      for (const [lineKey, lineDisc] of params.result.lineDiscounts.entries()) {
        if (lineDisc <= 0) continue;
        const targetLine = workingLines.find((l) => l.lineKey === lineKey);
        if (!targetLine) continue;
        const bounded = Math.min(lineDisc, targetLine.remainingPaise);
        if (bounded <= 0) continue;

        if (params.result.isOrderLevel) {
          targetLine.orderLevelDiscountAllocationPaise += bounded;
        } else {
          targetLine.itemDiscountPaise += bounded;
        }
        targetLine.remainingPaise -= bounded;
        if (!targetLine.appliedCampaignId) {
          targetLine.appliedCampaignId = params.campaign.id;
          targetLine.appliedPromotionId = params.rule?.id ?? null;
          targetLine.appliedCouponId = params.coupon?.id ?? null;
          targetLine.discountTypeSnapshot = params.promotionType;
          targetLine.promotionDescriptionSnapshot = params.description;
        }
        if (
          params.result.freeItems.some((fi) => fi.productVariantId === targetLine.productVariantId)
        ) {
          targetLine.isPromotionalFreeItem = true;
        }
        appliedLineKeys.push(lineKey);
      }

      appliedPromotions.push({
        campaignId: params.campaign.id,
        ruleId: params.rule?.id ?? null,
        couponId: params.coupon?.id ?? null,
        couponCode: params.coupon?.code ?? null,
        promotionType: params.promotionType,
        name: params.campaign.name,
        description: params.description,
        discountAmountPaise: discountTotal,
        stackingPolicy: params.campaign.stackingPolicy,
        stackingGroup: params.campaign.stackingGroup,
        appliedLineKeys,
        bogoFreeItemsGranted: params.result.freeItems,
      });

      usedCampaignIds.add(params.campaign.id);
      if (params.campaign.stackingGroup) {
        usedStackingGroups.add(params.campaign.stackingGroup);
      }
      if (params.campaign.stackingPolicy === PromotionStackingPolicy.EXCLUSIVE) {
        exclusiveApplied = true;
      }
      return true;
    };

    // Split automatic campaigns into line-level (Steps 3-5) vs order-level (Step 7)
    const isOrderLevelCampaign = (c: PromotionCampaignInput) =>
      c.campaignType === PromotionType.MINIMUM_ORDER_DISCOUNT ||
      c.campaignType === PromotionType.AUTOMATIC_CART_DISCOUNT ||
      c.campaignType === PromotionType.FIRST_ORDER_DISCOUNT;

    const lineAutoCampaigns = sortedAutomatic.filter((c) => !isOrderLevelCampaign(c));
    const orderAutoCampaigns = sortedAutomatic.filter((c) => isOrderLevelCampaign(c));

    const runAutomaticBatch = (batch: PromotionCampaignInput[]) => {
      for (const campaign of batch) {
        const elig = checkCampaignEligibility(campaign, false);
        if (!elig.ok) continue;

        if (campaign.isCustomerVisible) {
          eligiblePromotions.push({
            campaignId: campaign.id,
            name: campaign.name,
            description: campaign.customerDescription,
            campaignType: campaign.campaignType,
          });
        }

        const stackCheck = checkStackingCompatibility(campaign, false);
        if (!stackCheck.ok) {
          rejectedPromotions.push({
            campaignId: campaign.id,
            couponCode: null,
            reasonCode: PROMOTION_ERROR_CODES.PROMOTION_STACKING_NOT_ALLOWED,
            reasonMessage: stackCheck.reason,
          });
          continue;
        }

        const activeRules = campaign.rules
          .filter((r) => r.isActive && r.approvalStatus === ApprovalStatus.APPROVED)
          .sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));

        for (const rule of activeRules) {
          const outcome = evaluateRuleAgainstCart(campaign, rule);
          if (outcome.discountPaise > 0) {
            applyEvaluatedResult({
              campaign,
              rule,
              coupon: null,
              promotionType: rule.ruleType,
              description: campaign.customerDescription,
              result: outcome,
            });
            break; // One rule per campaign prevents duplicate application
          } else if (outcome.failureCode) {
            rejectedPromotions.push({
              campaignId: campaign.id,
              couponCode: null,
              reasonCode: outcome.failureCode,
              reasonMessage: outcome.failureMessage ?? 'Promotion condition not met',
            });
          }
        }
      }
    };

    // Steps 2–5: Product, Category, Quantity, Bundle & BOGO automatic promotions
    runAutomaticBatch(lineAutoCampaigns);

    // Step 6: Evaluate explicit coupon code (if supplied)
    let appliedCouponCode: string | null = null;
    let appliedCouponId: string | null = null;

    if (input.appliedCoupon) {
      const coupon = input.appliedCoupon;
      const failCoupon = (
        code: string,
        message: string,
        httpStatus = HttpStatus.CONFLICT,
      ): never => {
        throw new PromotionException(
          httpStatus,
          code as (typeof PROMOTION_ERROR_CODES)[keyof typeof PROMOTION_ERROR_CODES],
          message,
        );
      };

      const recordOrThrow = (code: string, message: string) => {
        if (input.strictCouponValidation) {
          failCoupon(code, message);
        }
        rejectedPromotions.push({
          campaignId: coupon.campaignId,
          couponCode: coupon.code,
          reasonCode: code,
          reasonMessage: message,
        });
      };

      if (coupon.approvalStatus !== ApprovalStatus.APPROVED) {
        recordOrThrow(
          PROMOTION_ERROR_CODES.PROMOTION_NOT_APPROVED,
          'This coupon has not been approved yet',
        );
      } else if (
        !coupon.isActive ||
        coupon.status === CouponStatus.PAUSED ||
        coupon.status === CouponStatus.REVOKED ||
        coupon.status === CouponStatus.DRAFT ||
        coupon.status === CouponStatus.PENDING_APPROVAL
      ) {
        recordOrThrow(
          PROMOTION_ERROR_CODES.PROMOTION_NOT_ACTIVE,
          'This coupon is currently paused or inactive',
        );
      } else if (coupon.status === CouponStatus.EXPIRED || nowMs > coupon.endsAt.getTime()) {
        recordOrThrow(PROMOTION_ERROR_CODES.PROMOTION_EXPIRED, 'This coupon has expired');
      } else if (nowMs < coupon.startsAt.getTime()) {
        recordOrThrow(PROMOTION_ERROR_CODES.PROMOTION_NOT_ACTIVE, 'This coupon is not active yet');
      } else if (
        coupon.globalUsageLimit !== null &&
        coupon.globalUsedCount >= coupon.globalUsageLimit
      ) {
        recordOrThrow(
          PROMOTION_ERROR_CODES.COUPON_USAGE_LIMIT_REACHED,
          'This coupon has reached its global redemption limit',
        );
      } else if (
        coupon.perCustomerUsageLimit !== null &&
        coupon.customerUsedCount >= coupon.perCustomerUsageLimit
      ) {
        recordOrThrow(
          PROMOTION_ERROR_CODES.COUPON_CUSTOMER_LIMIT_REACHED,
          'You have already reached the per-customer usage limit for this coupon',
        );
      } else if (
        input.orderChannel === 'B2B' &&
        coupon.businessSpecificLimit !== null &&
        coupon.businessUsedCount >= coupon.businessSpecificLimit
      ) {
        recordOrThrow(
          PROMOTION_ERROR_CODES.COUPON_CUSTOMER_LIMIT_REACHED,
          'Your business account has reached the usage limit for this coupon',
        );
      } else {
        const campElig = checkCampaignEligibility(coupon.campaign, true);
        if (!campElig.ok) {
          recordOrThrow(campElig.code, campElig.message);
        } else {
          const stackCheck = checkStackingCompatibility(coupon.campaign, true);
          if (!stackCheck.ok) {
            recordOrThrow(PROMOTION_ERROR_CODES.PROMOTION_STACKING_NOT_ALLOWED, stackCheck.reason);
          } else {
            const approvedRules = coupon.campaign.rules
              .filter((r) => r.isActive && r.approvalStatus === ApprovalStatus.APPROVED)
              .sort((a, b) => a.priority - b.priority);

            const syntheticRule: PromotionRuleInput = approvedRules[0] ?? {
              id: coupon.id,
              campaignId: coupon.campaignId,
              ruleName: coupon.code,
              ruleType: PromotionType.COUPON_CODE_DISCOUNT,
              discountValueType: coupon.discountValueType,
              discountBps: coupon.discountBps,
              discountAmountPaise: coupon.discountAmountPaise,
              maxDiscountAmountPaise: coupon.maxDiscountAmountPaise,
              minOrderValuePaise: coupon.minOrderValuePaise,
              minOrderQuantity: null,
              maxOrderQuantity: null,
              customerEligibility: coupon.campaign.customerEligibility,
              applicableProductIds: [],
              applicableVariantIds: [],
              applicableCategoryIds: [],
              excludedProductIds: [],
              excludedVariantIds: [],
              businessPricingTierId: null,
              firstOrderOnly: coupon.couponType === CouponType.FIRST_ORDER,
              firstOrderPolicy: 'NO_CONFIRMED_OR_PAID_ORDERS',
              customerSegments: [],
              quantitySlabs: null,
              bundleDefinition: null,
              bogoDefinition: null,
              isActive: true,
              approvalStatus: ApprovalStatus.APPROVED,
              priority: coupon.campaign.priority,
            };

            const outcome = evaluateRuleAgainstCart(coupon.campaign, syntheticRule, coupon);
            if (outcome.discountPaise > 0) {
              const applied = applyEvaluatedResult({
                campaign: coupon.campaign,
                rule: approvedRules[0] ? syntheticRule : null,
                coupon,
                promotionType:
                  coupon.campaign.campaignType === PromotionType.FIRST_ORDER_DISCOUNT
                    ? PromotionType.FIRST_ORDER_DISCOUNT
                    : PromotionType.COUPON_CODE_DISCOUNT,
                description:
                  coupon.description?.trim() ||
                  coupon.campaign.customerDescription ||
                  `Coupon ${coupon.code}`,
                result: outcome,
              });
              if (applied) {
                appliedCouponCode = coupon.code;
                appliedCouponId = coupon.id;
              }
            } else {
              recordOrThrow(
                outcome.failureCode ?? PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE,
                outcome.failureMessage ?? 'This coupon is not applicable to the current cart',
              );
            }
          }
        }
      }
    }

    // Step 7: Order-level automatic discounts
    runAutomaticBatch(orderAutoCampaigns);

    const lines: EvaluatedPromotionLineResult[] = workingLines.map((l) => {
      const totalDiscountPaise = l.itemDiscountPaise + l.orderLevelDiscountAllocationPaise;
      const finalLineTotalPaise = Math.max(0, l.lineSubtotalPaise - totalDiscountPaise);
      const discountedUnitPricePaise =
        l.quantity > 0 ? Math.floor(finalLineTotalPaise / l.quantity) : 0;

      return {
        lineKey: l.lineKey,
        productId: l.productId,
        productVariantId: l.productVariantId,
        sku: l.sku,
        productName: l.productName,
        variantName: l.variantName,
        quantity: l.quantity,
        originalUnitPricePaise: l.authoritativeUnitPricePaise,
        lineSubtotalPaise: l.lineSubtotalPaise,
        itemDiscountPaise: l.itemDiscountPaise,
        orderLevelDiscountAllocationPaise: l.orderLevelDiscountAllocationPaise,
        totalDiscountPaise,
        discountedUnitPricePaise,
        finalLineTotalPaise,
        appliedPromotionId: l.appliedPromotionId,
        appliedCampaignId: l.appliedCampaignId,
        appliedCouponId: l.appliedCouponId,
        discountTypeSnapshot: l.discountTypeSnapshot,
        promotionDescriptionSnapshot: l.promotionDescriptionSnapshot,
        isPromotionalFreeItem: l.isPromotionalFreeItem,
      };
    });

    const itemDiscountPaise = lines.reduce((acc, l) => acc + l.itemDiscountPaise, 0);
    const orderDiscountPaise = lines.reduce(
      (acc, l) => acc + l.orderLevelDiscountAllocationPaise,
      0,
    );
    const totalDiscountPaise = itemDiscountPaise + orderDiscountPaise;
    const discountedSubtotalPaise = Math.max(0, originalSubtotalPaise - totalDiscountPaise);
    const estimatedPayablePaise = discountedSubtotalPaise + deliveryFeePaise;

    return {
      eligiblePromotions,
      appliedPromotions,
      rejectedPromotions,
      lines,
      originalSubtotalPaise,
      itemDiscountPaise,
      orderDiscountPaise,
      totalDiscountPaise,
      discountedSubtotalPaise,
      deliveryFeePaise,
      estimatedPayablePaise,
      totalSavingsPaise: totalDiscountPaise,
      appliedCouponCode,
      appliedCouponId,
    };
  }

  private safeMultiplyPaise(unitPaise: number, qty: number): number {
    const prod = BigInt(unitPaise) * BigInt(qty);
    if (prod > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new PromotionException(
        HttpStatus.BAD_REQUEST,
        PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
        'Monetary calculation overflow',
      );
    }
    return Number(prod);
  }

  private allocateProportionalPaise(
    targets: Array<{ lineKey: string; weight: number }>,
    totalToAllocate: number,
  ): Map<string, number> {
    const result = new Map<string, number>();
    if (totalToAllocate <= 0 || targets.length === 0) {
      return result;
    }

    const totalWeight = targets.reduce((acc, t) => acc + Math.max(0, t.weight), 0);
    if (totalWeight <= 0) {
      return result;
    }

    let allocatedSum = 0;
    const sortedTargets = [...targets].sort((a, b) => b.weight - a.weight);

    for (const t of sortedTargets) {
      const safeWeight = Math.max(0, t.weight);
      const share = Math.floor(
        Number((BigInt(totalToAllocate) * BigInt(safeWeight)) / BigInt(totalWeight)),
      );
      const capped = Math.min(share, safeWeight);
      result.set(t.lineKey, capped);
      allocatedSum += capped;
    }

    let remainder = totalToAllocate - allocatedSum;
    for (const t of sortedTargets) {
      if (remainder <= 0) break;
      const current = result.get(t.lineKey) ?? 0;
      const headroom = Math.max(0, t.weight) - current;
      if (headroom > 0) {
        const add = Math.min(remainder, headroom);
        result.set(t.lineKey, current + add);
        remainder -= add;
      }
    }

    return result;
  }
}
