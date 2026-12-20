'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  PromotionErrorBanner,
  PromotionPortalShell,
  StatusPill,
} from '@/components/promotions/promotion-shell';
import { formatPaise } from '@/lib/business-api';
import {
  type AdminPromotionCampaignRecord,
  promotionApi,
  type PromotionAnalyticsSummary,
} from '@/lib/promotion-api';

const PROMO_TYPES = [
  'PERCENTAGE_DISCOUNT',
  'FIXED_AMOUNT_DISCOUNT',
  'FIRST_ORDER_DISCOUNT',
  'PRODUCT_DISCOUNT',
  'CATEGORY_DISCOUNT',
  'MINIMUM_ORDER_DISCOUNT',
  'QUANTITY_BASED_DISCOUNT',
  'BUNDLE_DISCOUNT',
  'BUY_ONE_GET_ONE',
  'FESTIVAL_CAMPAIGN',
  'AUTOMATIC_CART_DISCOUNT',
  'COUPON_CODE_DISCOUNT',
] as const;

export default function AdminPromotionsPage() {
  const [campaigns, setCampaigns] = useState<AdminPromotionCampaignRecord[]>([]);
  const [analytics, setAnalytics] = useState<PromotionAnalyticsSummary | null>(null);
  const [form, setForm] = useState(() => {
    const start = new Date();
    const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
    return {
      campaignCode: '',
      name: '',
      customerDescription: '',
      campaignType: 'COUPON_CODE_DISCOUNT',
      customerEligibility: 'B2C',
      isAutomatic: false,
      discountBps: 1000,
      maxDiscountAmountPaise: 20000,
      minOrderValuePaise: 100000,
      startsAt: start.toISOString().slice(0, 16),
      endsAt: end.toISOString().slice(0, 16),
    };
  });
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [campRes, analyticsRes] = await Promise.all([
        promotionApi.listCampaigns(),
        promotionApi.getAnalytics(),
      ]);
      setCampaigns(campRes.items);
      setAnalytics(analyticsRes);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice('');
    try {
      await promotionApi.createCampaign({
        campaignCode: form.campaignCode.trim().toUpperCase(),
        name: form.name.trim(),
        customerDescription: form.customerDescription.trim(),
        campaignType: form.campaignType,
        customerEligibility: form.customerEligibility,
        isAutomatic: form.isAutomatic,
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
        rules: [
          {
            ruleName: `${form.name.trim()} Rule`,
            ruleType: form.campaignType,
            discountValueType: 'PERCENTAGE',
            discountBps: form.discountBps,
            maxDiscountAmountPaise: form.maxDiscountAmountPaise || null,
            minOrderValuePaise: form.minOrderValuePaise || null,
            customerEligibility: form.customerEligibility,
          },
        ],
      });
      setNotice('Campaign draft created. Submit for MAIN_ADMIN approval.');
      await loadAll();
    } catch (err) {
      setError(err);
    }
  };

  const runAction = async (fn: () => Promise<unknown>, message: string) => {
    setError(null);
    setNotice('');
    try {
      await fn();
      setNotice(message);
      await loadAll();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <PromotionPortalShell
      scope="admin"
      title="Promotion Campaigns & Performance Analytics"
      subtitle="Create campaigns, enforce MAIN_ADMIN approval before activation, control pause/cancel state, and review redemptions."
    >
      <div className="space-y-6">
        <PromotionErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}

        {analytics && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
              <div className="text-xs text-text-secondary">Completed Redemptions</div>
              <div className="mt-1 font-display text-2xl font-semibold text-text-primary">
                {analytics.completedRedemptionCount}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
              <div className="text-xs text-text-secondary">Total Discount Granted</div>
              <div className="mt-1 font-display text-2xl font-semibold text-brand-primary">
                {formatPaise(analytics.totalDiscountGrantedPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
              <div className="text-xs text-text-secondary">Reserved / Released / Expired</div>
              <div className="mt-1 text-sm font-semibold text-text-primary">
                {analytics.reservedCount} / {analytics.releasedCount} / {analytics.expiredCount}
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
              <div className="text-xs text-text-secondary">B2C vs B2B Orders</div>
              <div className="mt-1 text-sm font-semibold text-text-primary">
                {analytics.b2cOrderCount} B2C • {analytics.b2bOrderCount} B2B
              </div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
              <div className="text-xs text-text-secondary">Average Order Value</div>
              <div className="mt-1 font-display text-xl font-semibold text-text-primary">
                {formatPaise(analytics.averageOrderValuePaise)}
              </div>
            </div>
          </div>
        )}

        <form
          onSubmit={handleCreate}
          className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm"
        >
          <h2 className="font-display text-lg font-semibold text-text-primary">
            Create Promotion Campaign Proposal
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <label htmlFor="campaign-code" className="sr-only">
              Campaign code
            </label>
            <input
              id="campaign-code"
              required
              placeholder="Campaign Code (e.g. DIWALI_2026)"
              value={form.campaignCode}
              onChange={(e) => setForm({ ...form, campaignCode: e.target.value.toUpperCase() })}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <label htmlFor="campaign-name" className="sr-only">
              Campaign name
            </label>
            <input
              id="campaign-name"
              required
              placeholder="Campaign Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <label htmlFor="campaign-type" className="sr-only">
              Campaign type
            </label>
            <select
              id="campaign-type"
              name="campaignType"
              value={form.campaignType}
              onChange={(e) => setForm({ ...form, campaignType: e.target.value })}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            >
              {PROMO_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-4">
            <label htmlFor="campaign-eligibility" className="sr-only">
              Customer eligibility
            </label>
            <select
              id="campaign-eligibility"
              name="customerEligibility"
              value={form.customerEligibility}
              onChange={(e) => setForm({ ...form, customerEligibility: e.target.value })}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            >
              <option value="B2C">B2C Only</option>
              <option value="B2B">B2B Only</option>
              <option value="BOTH">B2C + B2B</option>
            </select>
            <label htmlFor="campaign-discount-bps" className="sr-only">
              Discount in basis points
            </label>
            <input
              id="campaign-discount-bps"
              type="number"
              min={1}
              max={10000}
              value={form.discountBps}
              onChange={(e) => setForm({ ...form, discountBps: Number(e.target.value) || 0 })}
              placeholder="Discount bps (1000 = 10%)"
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <label htmlFor="campaign-starts-at" className="sr-only">
              Campaign start date and time
            </label>
            <input
              id="campaign-starts-at"
              name="startsAt"
              type="datetime-local"
              value={form.startsAt}
              onChange={(e) => setForm({ ...form, startsAt: e.target.value })}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <label htmlFor="campaign-ends-at" className="sr-only">
              Campaign end date and time
            </label>
            <input
              id="campaign-ends-at"
              name="endsAt"
              type="datetime-local"
              value={form.endsAt}
              onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
          </div>
          <label htmlFor="campaign-description" className="sr-only">
            Customer-facing offer description
          </label>
          <input
            id="campaign-description"
            required
            placeholder="Customer-facing offer description"
            value={form.customerDescription}
            onChange={(e) => setForm({ ...form, customerDescription: e.target.value })}
            className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
          />
          <label className="flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={form.isAutomatic}
              onChange={(e) => setForm({ ...form, isAutomatic: e.target.checked })}
            />
            Apply automatically in cart without coupon code
          </label>
          <button
            type="submit"
            className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
          >
            Create Draft Campaign
          </button>
        </form>

        <div className="space-y-3">
          {campaigns.map((camp) => (
            <div
              key={camp.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs text-text-secondary">{camp.campaignCode}</span>
                  <h3 className="font-display text-lg font-semibold text-text-primary">
                    {camp.name}
                  </h3>
                  <StatusPill status={camp.status} />
                  <StatusPill status={camp.approvalStatus} />
                </div>
                <p className="mt-1 text-xs text-text-secondary">
                  {camp.customerDescription} • Channel: {camp.customerEligibility} • Stacking:{' '}
                  {camp.stackingPolicy}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {camp.status === 'DRAFT' && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => promotionApi.submitCampaign(camp.id),
                        'Campaign submitted for approval.',
                      )
                    }
                    className="rounded border border-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary hover:bg-surface-cream"
                  >
                    Submit
                  </button>
                )}
                {camp.status === 'PENDING_APPROVAL' && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          () => promotionApi.approveCampaign(camp.id, 'Approved by MAIN_ADMIN'),
                          'Campaign approved.',
                        )
                      }
                      className="rounded bg-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                    >
                      Approve (MAIN_ADMIN)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void runAction(
                          () =>
                            promotionApi.rejectCampaign(
                              camp.id,
                              'Rejected during campaign governance review',
                            ),
                          'Campaign rejected.',
                        )
                      }
                      className="rounded border border-error/40 px-3 py-1.5 text-xs text-error hover:bg-error-surface"
                    >
                      Reject
                    </button>
                  </>
                )}
                {camp.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => promotionApi.pauseCampaign(camp.id, 'Paused by operations'),
                        'Campaign paused.',
                      )
                    }
                    className="rounded border border-warning/40 px-3 py-1.5 text-xs text-warning hover:bg-warning-surface"
                  >
                    Pause
                  </button>
                )}
                {(camp.status === 'ACTIVE' ||
                  camp.status === 'PAUSED' ||
                  camp.status === 'SCHEDULED') && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => promotionApi.cancelCampaign(camp.id, 'Cancelled by admin'),
                        'Campaign cancelled.',
                      )
                    }
                    className="rounded border border-error/40 px-3 py-1.5 text-xs text-error hover:bg-error-surface"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </PromotionPortalShell>
  );
}
