import { ApprovalStatus } from '../../../generated/prisma/client';
import {
  BusinessPricingService,
  type VariantPriceTierRuleInput,
} from '../business-pricing.service';

describe('BusinessPricingService', () => {
  const service = new BusinessPricingService();
  const now = new Date('2026-12-19T10:00:00.000Z');
  const past = new Date('2026-01-01T00:00:00.000Z');
  const future = new Date('2027-01-01T00:00:00.000Z');

  const rulesVariantA: VariantPriceTierRuleInput[] = [
    {
      id: 'rule-1-9',
      pricingTierId: 'tier-1',
      productVariantId: 'var-a',
      minQuantity: 1,
      maxQuantity: 9,
      unitPricePaise: 50000,
      currency: 'INR',
      effectiveFrom: past,
      effectiveTo: future,
      isActive: true,
      approvalStatus: ApprovalStatus.APPROVED,
    },
    {
      id: 'rule-10-24',
      pricingTierId: 'tier-1',
      productVariantId: 'var-a',
      minQuantity: 10,
      maxQuantity: 24,
      unitPricePaise: 47500,
      currency: 'INR',
      effectiveFrom: past,
      effectiveTo: future,
      isActive: true,
      approvalStatus: ApprovalStatus.APPROVED,
    },
    {
      id: 'rule-25-49',
      pricingTierId: 'tier-1',
      productVariantId: 'var-a',
      minQuantity: 25,
      maxQuantity: 49,
      unitPricePaise: 45000,
      currency: 'INR',
      effectiveFrom: past,
      effectiveTo: future,
      isActive: true,
      approvalStatus: ApprovalStatus.APPROVED,
    },
    {
      id: 'rule-50-plus',
      pricingTierId: 'tier-1',
      productVariantId: 'var-a',
      minQuantity: 50,
      maxQuantity: null,
      unitPricePaise: 42500,
      currency: 'INR',
      effectiveFrom: past,
      effectiveTo: future,
      isActive: true,
      approvalStatus: ApprovalStatus.APPROVED,
    },
  ];

  it('evaluates quantity breaks accurately at slab boundaries in integer paise', () => {
    const q9 = service.resolveVariantPriceForQuantity({
      quantity: 9,
      rules: rulesVariantA,
      now,
      tierIsActiveAndEffective: true,
      retailUnitPricePaise: 55000,
      currency: 'INR',
      allowRetailFallback: false,
    });
    expect(q9.unitPricePaise).toBe(50000);
    expect(q9.lineTotalPaise).toBe(450000);

    const q10 = service.resolveVariantPriceForQuantity({
      quantity: 10,
      rules: rulesVariantA,
      now,
      tierIsActiveAndEffective: true,
      retailUnitPricePaise: 55000,
      currency: 'INR',
      allowRetailFallback: false,
    });
    expect(q10.unitPricePaise).toBe(47500);
    expect(q10.lineTotalPaise).toBe(475000);

    const q25 = service.resolveVariantPriceForQuantity({
      quantity: 25,
      rules: rulesVariantA,
      now,
      tierIsActiveAndEffective: true,
      retailUnitPricePaise: 55000,
      currency: 'INR',
      allowRetailFallback: false,
    });
    expect(q25.unitPricePaise).toBe(45000);

    const q50 = service.resolveVariantPriceForQuantity({
      quantity: 50,
      rules: rulesVariantA,
      now,
      tierIsActiveAndEffective: true,
      retailUnitPricePaise: 55000,
      currency: 'INR',
      allowRetailFallback: false,
    });
    expect(q50.unitPricePaise).toBe(42500);
    expect(q50.lineTotalPaise).toBe(2125000);
  });

  it('ignores unapproved and expired rules, rejects missing pricing unless fallback enabled', () => {
    const unapprovedAndExpired: VariantPriceTierRuleInput[] = [
      {
        ...rulesVariantA[0]!,
        id: 'pending-1',
        approvalStatus: ApprovalStatus.PENDING,
      },
      {
        ...rulesVariantA[1]!,
        id: 'expired-1',
        effectiveTo: new Date('2026-12-01T00:00:00.000Z'),
      },
    ];

    expect(() =>
      service.resolveVariantPriceForQuantity({
        quantity: 10,
        rules: unapprovedAndExpired,
        now,
        tierIsActiveAndEffective: true,
        retailUnitPricePaise: 55000,
        currency: 'INR',
        allowRetailFallback: false,
      }),
    ).toThrow('No approved wholesale pricing rule is available');

    const fallback = service.resolveVariantPriceForQuantity({
      quantity: 10,
      rules: unapprovedAndExpired,
      now,
      tierIsActiveAndEffective: true,
      retailUnitPricePaise: 55000,
      currency: 'INR',
      allowRetailFallback: true,
    });
    expect(fallback.pricingSource).toBe('RETAIL_FALLBACK');
    expect(fallback.unitPricePaise).toBe(55000);
    expect(fallback.lineTotalPaise).toBe(550000);
  });

  it('rejects overlapping quantity/effective-date ranges and enforces MOQ/max limits', () => {
    expect(() =>
      service.assertNoOverlappingRules(
        {
          minQuantity: 20,
          maxQuantity: 30,
          effectiveFrom: past,
          effectiveTo: future,
        },
        rulesVariantA,
      ),
    ).toThrow('overlaps with existing');

    // Non-overlapping effective date window is permitted
    expect(() =>
      service.assertNoOverlappingRules(
        {
          minQuantity: 10,
          maxQuantity: 24,
          effectiveFrom: future,
          effectiveTo: null,
        },
        rulesVariantA,
      ),
    ).not.toThrow();

    expect(() =>
      service.resolveVariantPriceForQuantity({
        quantity: 0,
        rules: rulesVariantA,
        now,
        tierIsActiveAndEffective: true,
        retailUnitPricePaise: 55000,
        currency: 'INR',
        allowRetailFallback: false,
      }),
    ).toThrow('positive integer');

    expect(() =>
      service.resolveVariantPriceForQuantity({
        quantity: 3,
        rules: rulesVariantA,
        now,
        tierIsActiveAndEffective: true,
        retailUnitPricePaise: 55000,
        currency: 'INR',
        allowRetailFallback: false,
        minOrderQuantity: 5,
      }),
    ).toThrow('below minimum order quantity 5');
  });
});
