'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  PromotionErrorBanner,
  PromotionPortalShell,
  StatusPill,
} from '@/components/promotions/promotion-shell';
import { formatPaise } from '@/lib/business-api';
import { type ActiveOfferCampaign, promotionApi } from '@/lib/promotion-api';

export default function ActiveOffersPage() {
  const [offers, setOffers] = useState<ActiveOfferCampaign[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const loadOffers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await promotionApi.listActiveOffers();
      setOffers(res.items);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOffers();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOffers]);

  return (
    <PromotionPortalShell
      scope="customer"
      title="Current Storefront Offers & Coupons"
      subtitle="Verified promotional campaigns and coupon codes active right now."
    >
      <div className="space-y-6">
        <PromotionErrorBanner error={error} />

        {loading ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Loading approved offers...
          </div>
        ) : offers.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            No active promotional campaigns are currently running. Check back soon or apply an
            assigned coupon code in your{' '}
            <Link href="/cart" className="font-medium text-brand-primary underline">
              shopping cart
            </Link>
            .
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            {offers.map((campaign) => (
              <div
                key={campaign.campaignId}
                className="flex flex-col justify-between rounded-xl border border-border bg-surface p-6 shadow-sm"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-brand-secondary">
                      {campaign.campaignType.replaceAll('_', ' ')}
                    </span>
                    <StatusPill status={campaign.isAutomatic ? 'AUTOMATIC' : 'ACTIVE'} />
                  </div>
                  <h2 className="mt-2 font-display text-xl font-semibold text-text-primary">
                    {campaign.name}
                  </h2>
                  <p className="mt-2 text-sm text-text-secondary">{campaign.customerDescription}</p>
                  <p className="mt-2 text-xs text-text-secondary">
                    Eligible Channel: {campaign.customerEligibility} • Valid through{' '}
                    {new Date(campaign.endsAt).toLocaleDateString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                    })}
                  </p>
                </div>

                {campaign.coupons.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-border pt-3">
                    {campaign.coupons.map((cp) => (
                      <div
                        key={cp.couponId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-cream px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-mono text-sm font-semibold text-brand-primary">
                            {cp.code}
                          </span>
                          {cp.minOrderValuePaise != null && (
                            <span className="ml-2 text-text-secondary">
                              Min order {formatPaise(cp.minOrderValuePaise)}
                            </span>
                          )}
                        </div>
                        <Link
                          href="/cart"
                          className="rounded bg-brand-primary px-2.5 py-1 font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                        >
                          Use in Cart
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </PromotionPortalShell>
  );
}
