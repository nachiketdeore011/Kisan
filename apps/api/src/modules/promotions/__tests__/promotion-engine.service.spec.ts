import {
  ApprovalStatus,
  CouponStatus,
  CouponType,
  PromotionCampaignStatus,
  PromotionCustomerEligibility,
  PromotionDiscountValueType,
  PromotionStackingPolicy,
  PromotionType,
} from '../../../generated/prisma/client';
import {
  type CouponEvaluationInput,
  type PromotionCampaignInput,
  PromotionEngineService,
  type PromotionEvaluationLineInput,
  type PromotionRuleInput,
} from '../promotion-engine.service';
import { PROMOTION_ERROR_CODES, PromotionException } from '../promotion-errors';

describe('PromotionEngineService', () => {
  const engine = new PromotionEngineService();
  const now = new Date('2026-12-19T06:00:00.000Z');
  const startsAt = new Date('2026-12-01T00:00:00.000Z');
  const endsAt = new Date('2026-12-31T23:59:59.000Z');

  const makeLine = (
    overrides: Partial<PromotionEvaluationLineInput> = {},
  ): PromotionEvaluationLineInput => ({
    lineKey: 'line-1',
    productId: 'prod-1',
    productVariantId: 'var-1',
    categoryId: 'cat-1',
    sku: 'SKU-1',
    productName: 'Cold-Pressed Oil',
    variantName: '1 L',
    quantity: 2,
    authoritativeUnitPricePaise: 60000, // ₹600
    isWholesalePriced: false,
    availableStock: 50,
    ...overrides,
  });

  const makeRule = (overrides: Partial<PromotionRuleInput> = {}): PromotionRuleInput => ({
    id: 'rule-1',
    campaignId: 'camp-1',
    ruleName: 'Default rule',
    ruleType: PromotionType.PERCENTAGE_DISCOUNT,
    discountValueType: PromotionDiscountValueType.PERCENTAGE,
    discountBps: 1000,
    discountAmountPaise: null,
    maxDiscountAmountPaise: null,
    minOrderValuePaise: null,
    minOrderQuantity: null,
    maxOrderQuantity: null,
    customerEligibility: PromotionCustomerEligibility.B2C,
    applicableProductIds: [],
    applicableVariantIds: [],
    applicableCategoryIds: [],
    excludedProductIds: [],
    excludedVariantIds: [],
    businessPricingTierId: null,
    firstOrderOnly: false,
    firstOrderPolicy: null,
    customerSegments: [],
    quantitySlabs: null,
    bundleDefinition: null,
    bogoDefinition: null,
    isActive: true,
    approvalStatus: ApprovalStatus.APPROVED,
    priority: 10,
    ...overrides,
  });

  const makeCampaign = (
    overrides: Partial<PromotionCampaignInput> = {},
  ): PromotionCampaignInput => ({
    id: 'camp-1',
    campaignCode: 'CAMP_1',
    name: 'Test Campaign',
    customerDescription: 'Test offer',
    campaignType: PromotionType.PERCENTAGE_DISCOUNT,
    status: PromotionCampaignStatus.ACTIVE,
    approvalStatus: ApprovalStatus.APPROVED,
    startsAt,
    endsAt,
    customerEligibility: PromotionCustomerEligibility.B2C,
    priority: 10,
    stackingPolicy: PromotionStackingPolicy.EXCLUSIVE,
    stackingGroup: null,
    allowWholesaleStacking: false,
    isAutomatic: true,
    isCustomerVisible: true,
    globalUsageLimit: null,
    perCustomerUsageLimit: null,
    maxTotalDiscountBudgetPaise: null,
    rules: [makeRule()],
    ...overrides,
  });

  const makeCoupon = (overrides: Partial<CouponEvaluationInput> = {}): CouponEvaluationInput => {
    const campaign =
      overrides.campaign ??
      makeCampaign({
        id: 'camp-coupon',
        isAutomatic: false,
        campaignType: PromotionType.COUPON_CODE_DISCOUNT,
        rules: [makeRule({ id: 'rule-coupon', campaignId: 'camp-coupon' })],
      });
    return {
      id: 'coupon-1',
      code: 'TEST10',
      description: 'Test coupon 10%',
      campaignId: campaign.id,
      couponType: CouponType.PERCENTAGE,
      discountValueType: PromotionDiscountValueType.PERCENTAGE,
      discountBps: 1000,
      discountAmountPaise: null,
      minOrderValuePaise: 100000,
      maxDiscountAmountPaise: 20000,
      globalUsageLimit: null,
      perCustomerUsageLimit: null,
      businessSpecificLimit: null,
      startsAt,
      endsAt,
      isActive: true,
      status: CouponStatus.ACTIVE,
      approvalStatus: ApprovalStatus.APPROVED,
      globalUsedCount: 0,
      customerUsedCount: 0,
      businessUsedCount: 0,
      ...overrides,
      campaign,
    };
  };

  it('normalizes coupon codes properly', () => {
    expect(engine.normalizeCouponCode('  save10  ', false)).toBe('SAVE10');
    expect(engine.normalizeCouponCode('  Save10  ', true)).toBe('Save10');
  });

  it('validates non-overlapping quantity slabs', () => {
    expect(() =>
      engine.validateQuantitySlabs([
        { minQuantity: 5, maxQuantity: 9, discountBps: 500 },
        { minQuantity: 10, maxQuantity: 24, discountBps: 800 },
        { minQuantity: 25, maxQuantity: null, discountBps: 1200 },
      ]),
    ).not.toThrow();

    expect(() =>
      engine.validateQuantitySlabs([
        { minQuantity: 5, maxQuantity: 10, discountBps: 500 },
        { minQuantity: 10, maxQuantity: 20, discountBps: 800 },
      ]),
    ).toThrow(PromotionException);
  });

  it('applies percentage discount with maximum cap and minimum order value', () => {
    // 2 * ₹1,500 = ₹3,000 -> 10% = ₹300, capped at ₹200
    const res = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'cust-1',
      isFirstOrderEligible: true,
      items: [makeLine({ authoritativeUnitPricePaise: 150000, quantity: 2 })],
      automaticCampaigns: [],
      appliedCoupon: makeCoupon({
        discountBps: 1000,
        minOrderValuePaise: 100000,
        maxDiscountAmountPaise: 20000,
      }),
      strictCouponValidation: true,
    });

    expect(res.originalSubtotalPaise).toBe(300000);
    expect(res.totalDiscountPaise).toBe(20000);
    expect(res.discountedSubtotalPaise).toBe(280000);
    expect(res.appliedCouponCode).toBe('TEST10');
  });

  it('rejects fixed amount discount exceeding order value by clamping safely to non-negative total', () => {
    const res = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'cust-1',
      isFirstOrderEligible: false,
      items: [makeLine({ authoritativeUnitPricePaise: 30000, quantity: 1 })],
      automaticCampaigns: [
        makeCampaign({
          campaignType: PromotionType.FIXED_AMOUNT_DISCOUNT,
          rules: [
            makeRule({
              ruleType: PromotionType.FIXED_AMOUNT_DISCOUNT,
              discountValueType: PromotionDiscountValueType.FIXED_PAISE,
              discountBps: null,
              discountAmountPaise: 50000, // exceeds ₹300
            }),
          ],
        }),
      ],
    });

    expect(res.totalDiscountPaise).toBe(30000);
    expect(res.discountedSubtotalPaise).toBe(0);
    expect(res.estimatedPayablePaise).toBe(0);
  });

  it('enforces product and category scope strictly without leaking to unrelated items', () => {
    const res = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'cust-1',
      isFirstOrderEligible: false,
      items: [
        makeLine({
          lineKey: 'eligible',
          productId: 'prod-oil',
          productVariantId: 'var-oil',
          categoryId: 'cat-oil',
          quantity: 1,
          authoritativeUnitPricePaise: 100000,
        }),
        makeLine({
          lineKey: 'other',
          productId: 'prod-salt',
          productVariantId: 'var-salt',
          categoryId: 'cat-salt',
          quantity: 1,
          authoritativeUnitPricePaise: 50000,
        }),
      ],
      automaticCampaigns: [
        makeCampaign({
          campaignType: PromotionType.PRODUCT_DISCOUNT,
          rules: [
            makeRule({
              ruleType: PromotionType.PRODUCT_DISCOUNT,
              applicableProductIds: ['prod-oil'],
              discountBps: 1000,
            }),
          ],
        }),
      ],
    });

    expect(res.totalDiscountPaise).toBe(10000);
    const eligibleLine = res.lines.find((l) => l.lineKey === 'eligible')!;
    const otherLine = res.lines.find((l) => l.lineKey === 'other')!;
    expect(eligibleLine.totalDiscountPaise).toBe(10000);
    expect(otherLine.totalDiscountPaise).toBe(0);
  });

  it('applies quantity slab discount boundaries accurately (5-9: 5%, 10-24: 8%, 25+: 12%)', () => {
    const makeQtyCampaign = () =>
      makeCampaign({
        campaignType: PromotionType.QUANTITY_BASED_DISCOUNT,
        rules: [
          makeRule({
            ruleType: PromotionType.QUANTITY_BASED_DISCOUNT,
            quantitySlabs: [
              { minQuantity: 5, maxQuantity: 9, discountBps: 500 },
              { minQuantity: 10, maxQuantity: 24, discountBps: 800 },
              { minQuantity: 25, maxQuantity: null, discountBps: 1200 },
            ],
          }),
        ],
      });

    const q4 = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'c1',
      isFirstOrderEligible: false,
      items: [makeLine({ quantity: 4, authoritativeUnitPricePaise: 10000 })],
      automaticCampaigns: [makeQtyCampaign()],
    });
    expect(q4.totalDiscountPaise).toBe(0);

    const q10 = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'c1',
      isFirstOrderEligible: false,
      items: [makeLine({ quantity: 10, authoritativeUnitPricePaise: 10000 })],
      automaticCampaigns: [makeQtyCampaign()],
    });
    expect(q10.totalDiscountPaise).toBe(8000); // 8% of ₹1,000

    const q25 = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'c1',
      isFirstOrderEligible: false,
      items: [makeLine({ quantity: 25, authoritativeUnitPricePaise: 10000 })],
      automaticCampaigns: [makeQtyCampaign()],
    });
    expect(q25.totalDiscountPaise).toBe(30000); // 12% of ₹2,500
  });

  it('validates complete bundle composition before granting fixed bundle price discount', () => {
    const bundleCamp = makeCampaign({
      campaignType: PromotionType.BUNDLE_DISCOUNT,
      rules: [
        makeRule({
          ruleType: PromotionType.BUNDLE_DISCOUNT,
          discountValueType: PromotionDiscountValueType.FIXED_BUNDLE_PRICE_PAISE,
          discountBps: null,
          bundleDefinition: {
            requiredItems: [
              { productVariantId: 'v-a', quantity: 1 },
              { productVariantId: 'v-b', quantity: 1 },
            ],
            bundleFixedPricePaise: 80000,
          },
        }),
      ],
    });

    const missing = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'c1',
      isFirstOrderEligible: false,
      items: [
        makeLine({
          lineKey: 'a',
          productVariantId: 'v-a',
          quantity: 1,
          authoritativeUnitPricePaise: 50000,
        }),
      ],
      automaticCampaigns: [bundleCamp],
    });
    expect(missing.totalDiscountPaise).toBe(0);

    const complete = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'c1',
      isFirstOrderEligible: false,
      items: [
        makeLine({
          lineKey: 'a',
          productVariantId: 'v-a',
          quantity: 1,
          authoritativeUnitPricePaise: 50000,
        }),
        makeLine({
          lineKey: 'b',
          productVariantId: 'v-b',
          quantity: 1,
          authoritativeUnitPricePaise: 50000,
        }),
      ],
      automaticCampaigns: [bundleCamp],
    });
    expect(complete.totalDiscountPaise).toBe(20000);
    expect(complete.discountedSubtotalPaise).toBe(80000);
  });

  it('calculates same-product BOGO discount strictly for paid pairs with stock check', () => {
    const bogoCamp = makeCampaign({
      campaignType: PromotionType.BUY_ONE_GET_ONE,
      rules: [
        makeRule({
          ruleType: PromotionType.BUY_ONE_GET_ONE,
          discountValueType: PromotionDiscountValueType.FREE_ITEMS,
          discountBps: null,
          bogoDefinition: {
            buyVariantIds: ['v-1'],
            buyQuantity: 1,
            getVariantIds: ['v-1'],
            getQuantity: 1,
            sameProductOnly: true,
            maxRedemptions: 1,
            discountBps: 10000,
          },
        }),
      ],
    });

    const res = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'c1',
      isFirstOrderEligible: false,
      items: [
        makeLine({
          lineKey: 'bogo-line',
          productVariantId: 'v-1',
          quantity: 2,
          authoritativeUnitPricePaise: 40000,
          availableStock: 10,
        }),
      ],
      automaticCampaigns: [bogoCamp],
    });

    expect(res.totalDiscountPaise).toBe(40000);
    expect(res.lines[0]!.isPromotionalFreeItem).toBe(true);
    expect(res.discountedSubtotalPaise).toBe(40000);
  });

  it('blocks first-order discount when customer is not first-order eligible', () => {
    expect(() =>
      engine.evaluate({
        now,
        orderChannel: 'B2C',
        customerId: 'c-returning',
        isFirstOrderEligible: false,
        items: [makeLine({ quantity: 2, authoritativeUnitPricePaise: 60000 })],
        automaticCampaigns: [],
        appliedCoupon: makeCoupon({ couponType: CouponType.FIRST_ORDER }),
        strictCouponValidation: true,
      }),
    ).toThrow(PromotionException);
  });

  it('prevents exclusive promotions and B2B wholesale stacking when disallowed', () => {
    // Disallowed B2B wholesale stacking
    try {
      engine.evaluate({
        now,
        orderChannel: 'B2B',
        customerId: 'biz-cust',
        businessContext: {
          businessProfileId: 'bp-1',
          isApprovedActive: true,
          pricingTierId: 'tier-1',
          hasWholesalePricingApplied: true,
        },
        isFirstOrderEligible: false,
        items: [
          makeLine({ quantity: 10, authoritativeUnitPricePaise: 40000, isWholesalePriced: true }),
        ],
        automaticCampaigns: [],
        appliedCoupon: makeCoupon({
          campaign: makeCampaign({
            id: 'b2b-camp',
            isAutomatic: false,
            customerEligibility: PromotionCustomerEligibility.B2B,
            allowWholesaleStacking: false,
            rules: [
              makeRule({
                id: 'r-b2b',
                campaignId: 'b2b-camp',
                customerEligibility: PromotionCustomerEligibility.B2B,
              }),
            ],
          }),
        }),
        strictCouponValidation: true,
      });
      throw new Error('Expected PromotionException');
    } catch (err) {
      expect(err).toBeInstanceOf(PromotionException);
      expect((err as PromotionException).errorCode).toBe(
        PROMOTION_ERROR_CODES.PROMOTION_STACKING_NOT_ALLOWED,
      );
    }

    // Compatible line offer + stackable coupon works deterministically without duplicate discount
    const stacked = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'c-stack',
      isFirstOrderEligible: false,
      items: [makeLine({ quantity: 2, authoritativeUnitPricePaise: 100000 })], // ₹2,000
      automaticCampaigns: [
        makeCampaign({
          id: 'auto-1',
          campaignType: PromotionType.PRODUCT_DISCOUNT,
          stackingPolicy: PromotionStackingPolicy.STACKABLE_WITH_COUPON,
          stackingGroup: 'GRP_LINE',
          rules: [
            makeRule({
              id: 'r-auto-1',
              campaignId: 'auto-1',
              ruleType: PromotionType.PRODUCT_DISCOUNT,
              applicableProductIds: ['prod-1'],
              discountBps: 1000, // 10% = ₹200 -> remaining ₹1,800
            }),
          ],
        }),
      ],
      appliedCoupon: makeCoupon({
        discountBps: 1000, // 10% of remaining ₹1,800 = ₹180
        minOrderValuePaise: 100000,
        maxDiscountAmountPaise: 50000,
        campaign: makeCampaign({
          id: 'camp-coupon-stack',
          isAutomatic: false,
          campaignType: PromotionType.COUPON_CODE_DISCOUNT,
          stackingPolicy: PromotionStackingPolicy.STACKABLE_WITH_LINE_OFFERS,
          stackingGroup: 'GRP_COUPON',
          rules: [
            makeRule({
              id: 'r-coupon-stack',
              campaignId: 'camp-coupon-stack',
              ruleType: PromotionType.COUPON_CODE_DISCOUNT,
              discountBps: 1000,
            }),
          ],
        }),
      }),
      strictCouponValidation: true,
    });

    expect(stacked.itemDiscountPaise).toBe(20000);
    expect(stacked.orderDiscountPaise).toBe(18000);
    expect(stacked.totalDiscountPaise).toBe(38000);
    expect(stacked.discountedSubtotalPaise).toBe(162000);
  });

  it('rejects mutually exclusive stacking groups', () => {
    const res = engine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: 'c-grp',
      isFirstOrderEligible: false,
      items: [makeLine({ quantity: 1, authoritativeUnitPricePaise: 100000 })],
      automaticCampaigns: [
        makeCampaign({
          id: 'g1',
          priority: 1,
          stackingPolicy: PromotionStackingPolicy.STACKABLE_ALL,
          stackingGroup: 'FESTIVAL_GRP',
          rules: [makeRule({ id: 'rg1', campaignId: 'g1', discountBps: 1000 })],
        }),
        makeCampaign({
          id: 'g2',
          priority: 2,
          stackingPolicy: PromotionStackingPolicy.STACKABLE_ALL,
          stackingGroup: 'FESTIVAL_GRP',
          rules: [makeRule({ id: 'rg2', campaignId: 'g2', discountBps: 500 })],
        }),
      ],
    });

    expect(res.appliedPromotions).toHaveLength(1);
    expect(res.appliedPromotions[0]!.campaignId).toBe('g1');
    expect(res.totalDiscountPaise).toBe(10000);
    expect(res.rejectedPromotions.some((r) => r.campaignId === 'g2')).toBe(true);
  });
});
