'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import { businessApi, formatPaise } from '@/lib/business-api';

export default function AdminBusinessPricingPage() {
  const [tiers, setTiers] = useState<Awaited<ReturnType<typeof businessApi.listPricingTiers>>>([]);
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [tierForm, setTierForm] = useState({
    tierCode: 'DISTRIBUTOR',
    tierName: 'Distributor Wholesale',
    description: '',
    effectiveFrom: new Date().toISOString(),
  });
  const [ruleForm, setRuleForm] = useState({
    pricingTierId: '',
    productVariantId: '',
    minQuantity: 10,
    maxQuantity: 24,
    unitPricePaise: 47500,
    effectiveFrom: new Date().toISOString(),
    changeReason: '',
  });
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  const loadPricing = useCallback(async () => {
    setError(null);
    try {
      const [tierList, hist] = await Promise.all([
        businessApi.listPricingTiers(),
        businessApi.getPricingHistory(),
      ]);
      setTiers(tierList);
      setHistory(hist.items);
      const firstTierId = tierList[0]?.id;
      if (firstTierId && !ruleForm.pricingTierId) {
        setRuleForm((prev) => ({ ...prev, pricingTierId: firstTierId }));
      }
    } catch (err) {
      setError(err);
    }
  }, [ruleForm.pricingTierId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPricing();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadPricing]);

  const handleCreateTier = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice('');
    try {
      await businessApi.createPricingTier(tierForm);
      setNotice('Wholesale pricing tier created.');
      await loadPricing();
    } catch (err) {
      setError(err);
    }
  };

  const handleProposeRule = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice('');
    try {
      await businessApi.createPricingRuleProposal({
        ...ruleForm,
        maxQuantity: ruleForm.maxQuantity || null,
      });
      setNotice('Pricing rule proposed for MAIN_ADMIN approval.');
      await loadPricing();
    } catch (err) {
      setError(err);
    }
  };

  const handleApproveRule = async (ruleId: string) => {
    setError(null);
    try {
      await businessApi.approvePricingRule(ruleId, 'Approved via Admin B2B Pricing Console');
      setNotice('Pricing rule approved.');
      await loadPricing();
    } catch (err) {
      setError(err);
    }
  };

  const handleRejectRule = async (ruleId: string) => {
    setError(null);
    try {
      await businessApi.rejectPricingRule(ruleId, 'Rejected during commercial pricing review');
      setNotice('Pricing rule rejected.');
      await loadPricing();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="admin"
      title="Wholesale Pricing Tiers & Rule Approvals"
      subtitle="Configure variant-specific bulk slabs, enforce dual control via MAIN_ADMIN approval, and inspect price history."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <form
            onSubmit={handleCreateTier}
            className="space-y-3 rounded-xl border border-border bg-surface p-6 shadow-sm"
          >
            <h2 className="font-display text-lg font-semibold text-text-primary">
              Create Wholesale Tier
            </h2>
            <label htmlFor="pricing-tier-code" className="sr-only">
              Tier code
            </label>
            <input
              id="pricing-tier-code"
              required
              placeholder="Tier Code (e.g. BULK_BUYER)"
              value={tierForm.tierCode}
              onChange={(e) => setTierForm({ ...tierForm, tierCode: e.target.value.toUpperCase() })}
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <label htmlFor="pricing-tier-name" className="sr-only">
              Tier display name
            </label>
            <input
              id="pricing-tier-name"
              required
              placeholder="Tier Display Name"
              value={tierForm.tierName}
              onChange={(e) => setTierForm({ ...tierForm, tierName: e.target.value })}
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
            >
              Create Pricing Tier
            </button>
          </form>

          <form
            onSubmit={handleProposeRule}
            className="space-y-3 rounded-xl border border-border bg-surface p-6 shadow-sm"
          >
            <h2 className="font-display text-lg font-semibold text-text-primary">
              Propose Variant Quantity Slab
            </h2>
            <label htmlFor="pricing-rule-tier" className="sr-only">
              Pricing tier
            </label>
            <select
              id="pricing-rule-tier"
              name="pricingTier"
              value={ruleForm.pricingTierId}
              onChange={(e) => setRuleForm({ ...ruleForm, pricingTierId: e.target.value })}
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            >
              <option value="">Select Pricing Tier</option>
              {tiers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.tierCode} — {t.tierName}
                </option>
              ))}
            </select>
            <label htmlFor="pricing-rule-variant" className="sr-only">
              Product variant ID
            </label>
            <input
              id="pricing-rule-variant"
              required
              placeholder="ProductVariant UUID"
              value={ruleForm.productVariantId}
              onChange={(e) => setRuleForm({ ...ruleForm, productVariantId: e.target.value })}
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-3 gap-2">
              <label htmlFor="pricing-min-quantity" className="sr-only">
                Minimum quantity
              </label>
              <input
                id="pricing-min-quantity"
                type="number"
                min={1}
                value={ruleForm.minQuantity}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, minQuantity: Number(e.target.value) || 1 })
                }
                placeholder="Min Qty"
                className="rounded-md border border-border-strong bg-surface px-2.5 py-2 text-sm"
              />
              <label htmlFor="pricing-max-quantity" className="sr-only">
                Maximum quantity
              </label>
              <input
                id="pricing-max-quantity"
                type="number"
                min={1}
                value={ruleForm.maxQuantity}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, maxQuantity: Number(e.target.value) || 0 })
                }
                placeholder="Max Qty"
                className="rounded-md border border-border-strong bg-surface px-2.5 py-2 text-sm"
              />
              <label htmlFor="pricing-unit-price" className="sr-only">
                Unit price in paise
              </label>
              <input
                id="pricing-unit-price"
                type="number"
                min={1}
                value={ruleForm.unitPricePaise}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, unitPricePaise: Number(e.target.value) || 1 })
                }
                placeholder="Paise"
                className="rounded-md border border-border-strong bg-surface px-2.5 py-2 text-sm"
              />
            </div>
            <label htmlFor="pricing-change-reason" className="sr-only">
              Change reason
            </label>
            <input
              id="pricing-change-reason"
              required
              placeholder="Change reason"
              value={ruleForm.changeReason}
              onChange={(e) => setRuleForm({ ...ruleForm, changeReason: e.target.value })}
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
            >
              Propose Pricing Rule
            </button>
          </form>
        </div>

        <div className="space-y-4">
          {tiers.map((tier) => (
            <div key={tier.id} className="rounded-xl border border-border bg-surface p-6 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-lg font-semibold text-text-primary">
                    {tier.tierName} ({tier.tierCode})
                  </h3>
                  <p className="text-xs text-text-secondary">{tier.description || 'Active tier'}</p>
                </div>
                <StatusPill status={tier.isActive ? 'ACTIVE' : 'SUSPENDED'} />
              </div>

              <div className="mt-4 divide-y divide-border text-sm">
                {tier.variantPriceTiers.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5"
                  >
                    <div>
                      <div className="font-mono text-xs text-text-primary">
                        Variant: {rule.productVariantId} • Qty {rule.minQuantity}
                        {rule.maxQuantity ? `–${rule.maxQuantity}` : '+'} →{' '}
                        <strong>{formatPaise(rule.unitPricePaise, rule.currency)}</strong>
                      </div>
                      <div className="text-xs text-text-secondary">{rule.changeReason}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusPill status={rule.approvalStatus} />
                      {rule.approvalStatus === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleApproveRule(rule.id)}
                            className="rounded bg-brand-primary px-2.5 py-1 text-xs text-brand-primary-foreground hover:bg-brand-primary-hover"
                          >
                            Approve (MAIN_ADMIN)
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRejectRule(rule.id)}
                            className="rounded border border-error/40 px-2.5 py-1 text-xs text-error hover:bg-error-surface"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
          <h3 className="font-display text-base font-semibold text-text-primary">
            Recent Immutable Pricing History ({history.length})
          </h3>
        </div>
      </div>
    </B2bPortalShell>
  );
}
