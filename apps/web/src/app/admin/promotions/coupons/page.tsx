'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  PromotionErrorBanner,
  PromotionPortalShell,
  StatusPill,
} from '@/components/promotions/promotion-shell';
import { formatPaise } from '@/lib/business-api';
import {
  type AdminCouponRecord,
  type AdminPromotionCampaignRecord,
  promotionApi,
} from '@/lib/promotion-api';

export default function AdminCouponsPage() {
  const [coupons, setCoupons] = useState<AdminCouponRecord[]>([]);
  const [campaigns, setCampaigns] = useState<AdminPromotionCampaignRecord[]>([]);
  const [form, setForm] = useState(() => {
    const start = new Date();
    const end = new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
    return {
      code: '',
      description: '',
      campaignId: '',
      couponType: 'PERCENTAGE',
      discountValueType: 'PERCENTAGE',
      discountBps: 1000,
      minOrderValuePaise: 100000,
      maxDiscountAmountPaise: 20000,
      globalUsageLimit: 100,
      perCustomerUsageLimit: 1,
      startsAt: start.toISOString().slice(0, 16),
      endsAt: end.toISOString().slice(0, 16),
    };
  });
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [cpRes, campRes] = await Promise.all([
        promotionApi.listCoupons(),
        promotionApi.listCampaigns(),
      ]);
      setCoupons(cpRes.items);
      setCampaigns(campRes.items);
      const firstId = campRes.items[0]?.id;
      if (firstId && !form.campaignId) {
        setForm((prev) => ({ ...prev, campaignId: firstId }));
      }
    } catch (err) {
      setError(err);
    }
  }, [form.campaignId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice('');
    try {
      await promotionApi.createCoupon({
        code: form.code.trim().toUpperCase(),
        description: form.description || undefined,
        campaignId: form.campaignId,
        couponType: form.couponType,
        discountValueType: form.discountValueType,
        discountBps: form.discountValueType === 'PERCENTAGE' ? form.discountBps : undefined,
        minOrderValuePaise: form.minOrderValuePaise || undefined,
        maxDiscountAmountPaise: form.maxDiscountAmountPaise || undefined,
        globalUsageLimit: form.globalUsageLimit || undefined,
        perCustomerUsageLimit: form.perCustomerUsageLimit || undefined,
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
      });
      setForm((prev) => ({ ...prev, code: '', description: '' }));
      setNotice('Coupon proposal created. MAIN_ADMIN approval required before activation.');
      await loadData();
    } catch (err) {
      setError(err);
    }
  };

  const runAction = async (fn: () => Promise<unknown>, msg: string) => {
    setError(null);
    setNotice('');
    try {
      await fn();
      setNotice(msg);
      await loadData();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <PromotionPortalShell
      scope="admin"
      title="Coupon Codes, Usage Limits & Revocation"
      subtitle="Create normalized coupons under approved campaigns and manage global or per-customer limits."
    >
      <div className="space-y-6">
        <PromotionErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}

        <form
          onSubmit={handleCreate}
          className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm"
        >
          <h2 className="font-display text-lg font-semibold text-text-primary">Create Coupon</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <label htmlFor="coupon-code" className="sr-only">
              Coupon code
            </label>
            <input
              id="coupon-code"
              required
              placeholder="Coupon Code"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 font-mono text-sm uppercase"
            />
            <label htmlFor="coupon-campaign" className="sr-only">
              Coupon campaign
            </label>
            <select
              id="coupon-campaign"
              name="campaignId"
              required
              value={form.campaignId}
              onChange={(e) => setForm({ ...form, campaignId: e.target.value })}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            >
              <option value="">Select Campaign</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.campaignCode} — {c.name}
                </option>
              ))}
            </select>
            <label htmlFor="coupon-customer-limit" className="sr-only">
              Per-customer usage limit
            </label>
            <input
              id="coupon-customer-limit"
              type="number"
              min={1}
              value={form.perCustomerUsageLimit}
              onChange={(e) =>
                setForm({ ...form, perCustomerUsageLimit: Number(e.target.value) || 1 })
              }
              placeholder="Per-customer limit"
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <label htmlFor="coupon-discount-bps" className="sr-only">
              Discount in basis points
            </label>
            <input
              id="coupon-discount-bps"
              type="number"
              min={1}
              max={10000}
              value={form.discountBps}
              onChange={(e) => setForm({ ...form, discountBps: Number(e.target.value) || 0 })}
              placeholder="Discount bps"
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <label htmlFor="coupon-min-order-value" className="sr-only">
              Minimum order value in paise
            </label>
            <input
              id="coupon-min-order-value"
              type="number"
              min={0}
              value={form.minOrderValuePaise}
              onChange={(e) =>
                setForm({ ...form, minOrderValuePaise: Number(e.target.value) || 0 })
              }
              placeholder="Min order paise"
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
            <label htmlFor="coupon-global-limit" className="sr-only">
              Global usage limit
            </label>
            <input
              id="coupon-global-limit"
              type="number"
              min={1}
              value={form.globalUsageLimit}
              onChange={(e) => setForm({ ...form, globalUsageLimit: Number(e.target.value) || 1 })}
              placeholder="Global limit"
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
          </div>
          <button
            type="submit"
            className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
          >
            Create Coupon Proposal
          </button>
        </form>

        <div className="space-y-3">
          {coupons.map((cp) => (
            <div
              key={cp.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-5 shadow-sm"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-base font-semibold text-brand-primary">
                    {cp.code}
                  </span>
                  <StatusPill status={cp.status} />
                  <StatusPill status={cp.approvalStatus} />
                </div>
                <p className="mt-1 text-xs text-text-secondary">
                  Campaign: {cp.campaign?.name ?? cp.campaignId} • Min Order:{' '}
                  {cp.minOrderValuePaise != null ? formatPaise(cp.minOrderValuePaise) : 'None'} •
                  Limits: {cp.globalUsageLimit ?? '∞'} global / {cp.perCustomerUsageLimit ?? '∞'}{' '}
                  per customer
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {cp.status === 'PENDING_APPROVAL' && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => promotionApi.approveCoupon(cp.id, 'Approved by MAIN_ADMIN'),
                        `Coupon ${cp.code} activated.`,
                      )
                    }
                    className="rounded bg-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                  >
                    Approve (MAIN_ADMIN)
                  </button>
                )}
                {cp.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => promotionApi.pauseCoupon(cp.id, 'Paused by operations'),
                        `Coupon ${cp.code} paused.`,
                      )
                    }
                    className="rounded border border-warning/40 px-3 py-1.5 text-xs text-warning hover:bg-warning-surface"
                  >
                    Pause
                  </button>
                )}
                {cp.status !== 'REVOKED' && (
                  <button
                    type="button"
                    onClick={() =>
                      void runAction(
                        () => promotionApi.revokeCoupon(cp.id, 'Revoked by administrator'),
                        `Coupon ${cp.code} revoked.`,
                      )
                    }
                    className="rounded border border-error/40 px-3 py-1.5 text-xs text-error hover:bg-error-surface"
                  >
                    Revoke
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
