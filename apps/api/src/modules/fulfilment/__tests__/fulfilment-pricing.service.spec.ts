import { FulfilmentExecutionType, PackageUnit } from '../../../generated/prisma/client';
import { FulfilmentPricingService } from '../fulfilment-pricing.service';

describe('FulfilmentPricingService', () => {
  const service = new FulfilmentPricingService();

  const sampleRule = {
    id: 'rule-1',
    ruleName: 'Nashik Standard',
    deliveryZone: 'NASHIK_CENTRAL',
    baseChargePaise: 3000,
    baseDistanceKm: 5,
    additionalDistanceKmStep: 2,
    additionalDistanceChargePaise: 1000,
    baseWeightGrams: 2000,
    additionalWeightGramsStep: 1000,
    additionalWeightChargePaise: 1500,
    minChargePaise: 2500,
    maxChargePaise: 15000,
    distanceBands: null,
    weightBands: null,
  };

  it('computes exact distance & weight slab boundaries in integer paise', () => {
    const exactBase = service.calculateCharge({
      fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
      items: [
        {
          id: 'item-1',
          skuSnapshot: 'GHEE-1KG',
          quantity: 2,
          productSnapshot: {},
          productVariant: { packageQuantity: 1, packageUnit: PackageUnit.KG, weightGrams: null },
        },
      ],
      distanceKm: 5,
      pricingRule: sampleRule,
      postalCode: '422001',
      deliveryZone: 'NASHIK_CENTRAL',
    });
    expect(exactBase.totalWeightGrams).toBe(2000);
    expect(exactBase.deliveryChargePaise).toBe(3000);

    // Just over base distance (5.01 km -> +1 distance step = +1000) & over base weight (2500g -> +1 weight step = +1500)
    const stepped = service.calculateCharge({
      fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
      items: [
        {
          id: 'item-2',
          skuSnapshot: 'OIL-500G',
          quantity: 5,
          productSnapshot: {},
          productVariant: { packageQuantity: 500, packageUnit: PackageUnit.G, weightGrams: null },
        },
      ],
      distanceKm: 5.01,
      pricingRule: sampleRule,
      postalCode: '422001',
      deliveryZone: 'NASHIK_CENTRAL',
    });
    expect(stepped.totalWeightGrams).toBe(2500);
    expect(stepped.deliveryChargePaise).toBe(5500);

    // Clamps to maxChargePaise
    const clampedMax = service.calculateCharge({
      fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
      items: [
        {
          id: 'item-3',
          skuSnapshot: 'SALT-1KG',
          quantity: 20,
          productSnapshot: {},
          productVariant: { packageQuantity: 1, packageUnit: PackageUnit.KG, weightGrams: null },
        },
      ],
      distanceKm: 25,
      pricingRule: sampleRule,
      postalCode: '422001',
      deliveryZone: 'NASHIK_CENTRAL',
    });
    expect(clampedMax.deliveryChargePaise).toBe(15000);
  });

  it('throws configuration errors when weight, distance, or pricing rule is missing', () => {
    expect(() =>
      service.calculateCharge({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        items: [
          {
            id: 'item-ml',
            skuSnapshot: 'OIL-1L-NO-WEIGHT',
            quantity: 1,
            productSnapshot: {},
            productVariant: { packageQuantity: 1, packageUnit: PackageUnit.L, weightGrams: null },
          },
        ],
        distanceKm: 4,
        pricingRule: sampleRule,
      }),
    ).toThrow('Verified product weight in grams is missing');

    expect(() =>
      service.calculateCharge({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        items: [
          {
            id: 'item-ok',
            skuSnapshot: 'SALT-500G',
            quantity: 1,
            productSnapshot: {},
            productVariant: { packageQuantity: 500, packageUnit: PackageUnit.G, weightGrams: 500 },
          },
        ],
        distanceKm: null,
        pricingRule: sampleRule,
        postalCode: '422001',
      }),
    ).toThrow('Trusted distance configuration is missing');
  });

  it('returns zero delivery fee for STORE_PICKUP', () => {
    const pickup = service.calculateCharge({
      fulfilmentType: FulfilmentExecutionType.STORE_PICKUP,
      items: [
        {
          id: 'item-ok',
          skuSnapshot: 'SALT-500G',
          quantity: 2,
          productSnapshot: {},
          productVariant: { packageQuantity: 500, packageUnit: PackageUnit.G, weightGrams: 500 },
        },
      ],
      distanceKm: null,
      pricingRule: null,
    });
    expect(pickup.deliveryChargePaise).toBe(0);
    expect(pickup.totalWeightGrams).toBe(1000);
  });

  it('supports explicit distanceBands, weightBands, and multiple zone pricing rules', () => {
    const bandedOuterRule = {
      id: 'rule-outer',
      ruleName: 'Nashik Outer Banded',
      deliveryZone: 'NASHIK_OUTER',
      baseChargePaise: 5000,
      baseDistanceKm: 10,
      additionalDistanceKmStep: 5,
      additionalDistanceChargePaise: 2000,
      baseWeightGrams: 1000,
      additionalWeightGramsStep: 1000,
      additionalWeightChargePaise: 1500,
      minChargePaise: 3000,
      maxChargePaise: 20000,
      distanceBands: [
        { upToKm: 3, chargePaise: 2500 },
        { upToKm: 8, chargePaise: 4500 },
      ],
      weightBands: [
        { upToGrams: 1000, additionalChargePaise: 0 },
        { upToGrams: 5000, additionalChargePaise: 1200 },
      ],
    };

    const res = service.calculateCharge({
      fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
      items: [
        {
          id: 'item-band',
          skuSnapshot: 'SALT-1KG',
          quantity: 3,
          productSnapshot: {},
          productVariant: { packageQuantity: 1, packageUnit: PackageUnit.KG, weightGrams: 1000 },
        },
      ],
      distanceKm: 6.5,
      pricingRule: bandedOuterRule,
      postalCode: '422011',
      deliveryZone: 'NASHIK_OUTER',
    });

    // 6.5 km falls in upToKm=8 band (4500 paise); 3000g falls in upToGrams=5000 band (+1200 paise) -> 5700 paise
    expect(res.totalWeightGrams).toBe(3000);
    expect(res.deliveryChargePaise).toBe(5700);
    expect(res.pricingRuleId).toBe('rule-outer');
  });
});
