'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { commerceRequest } from '@/lib/commerce-api';
import { useLocale } from '@/lib/i18n';

interface CmsAnnouncement {
  id: string;
  text: string;
  linkUrl: string | null;
}

interface ActiveCampaignSnippet {
  campaignId: string;
  name: string;
  customerDescription: string;
}

export function AnnouncementBar() {
  const { locale } = useLocale();
  const [cmsItem, setCmsItem] = useState<CmsAnnouncement | null>(null);
  const [promoItem, setPromoItem] = useState<ActiveCampaignSnippet | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void Promise.allSettled([
        commerceRequest<CmsAnnouncement[]>(
          `/api/v1/content/announcements?locale=${encodeURIComponent(locale)}&placement=TOP_BAR`,
        ),
        commerceRequest<{ items: ActiveCampaignSnippet[] }>('/api/v1/promotions/active'),
      ]).then(([cmsRes, promoRes]) => {
        if (cmsRes.status === 'fulfilled' && cmsRes.value?.[0]) {
          setCmsItem(cmsRes.value[0]);
        } else {
          setCmsItem(null);
        }
        if (promoRes.status === 'fulfilled' && promoRes.value.items?.[0]) {
          setPromoItem(promoRes.value.items[0]);
        } else {
          setPromoItem(null);
        }
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [locale]);

  if (cmsItem) {
    return (
      <div className="bg-brand-primary text-brand-primary-foreground">
        <div className="mx-auto flex max-w-7xl items-center justify-center px-4 py-2 text-xs tracking-wide sm:px-6 lg:px-8">
          <span>
            {cmsItem.text}{' '}
            {cmsItem.linkUrl && (
              <Link href={cmsItem.linkUrl} className="underline underline-offset-2 hover:opacity-90">
                Learn more
              </Link>
            )}
          </span>
        </div>
      </div>
    );
  }

  if (promoItem) {
    return (
      <div className="bg-brand-primary text-brand-primary-foreground">
        <div className="mx-auto flex max-w-7xl items-center justify-center px-4 py-2 text-xs tracking-wide sm:px-6 lg:px-8">
          <span>
            <strong className="font-semibold">{promoItem.name}</strong> —{' '}
            {promoItem.customerDescription}{' '}
            <Link href="/offers" className="underline underline-offset-2 hover:opacity-90">
              View offers
            </Link>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-brand-primary text-brand-primary-foreground">
      <div className="mx-auto flex max-w-7xl items-center justify-center px-4 py-2 text-xs tracking-wide sm:px-6 lg:px-8">
        <span>
          Direct from our single company pantry · Sunday preorders close Fridays when enabled ·{' '}
          <Link href="/products" className="underline underline-offset-2 hover:opacity-90">
            Explore catalogue
          </Link>
        </span>
      </div>
    </div>
  );
}
