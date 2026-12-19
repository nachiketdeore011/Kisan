'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { commerceRequest, formatRupees } from '@/lib/commerce-api';

interface RecentlyViewedItem {
  productId: string;
  viewedAt: string;
  product: {
    id: string;
    name: string;
    slug: string;
    category: { name: string };
    minPricePaise: number | null;
  };
}

export function RecentlyViewedStrip() {
  const [items, setItems] = useState<RecentlyViewedItem[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void commerceRequest<{ items: RecentlyViewedItem[] }>('/api/v1/me/recently-viewed')
        .then((res) => setItems(res.items.slice(0, 4)))
        .catch(() => setItems([]));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  if (items.length === 0) {
    return null;
  }

  return (
    <section className="space-y-4 border-t border-border pt-10">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-2xl font-medium text-text-primary">Recently Viewed</h2>
        <Link href="/account" className="text-xs font-medium text-brand-primary underline underline-offset-4">
          Manage in Account
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((item) => (
          <Link
            key={item.productId}
            href={`/products/${item.product.slug}`}
            className="rounded-lg border border-border bg-surface p-4 transition-colors hover:border-brand-primary"
          >
            <p className="text-[11px] uppercase tracking-wider text-text-secondary">
              {item.product.category.name}
            </p>
            <p className="mt-1 font-display text-base font-medium text-text-primary">
              {item.product.name}
            </p>
            {item.product.minPricePaise !== null && (
              <p className="mt-2 text-sm font-semibold text-brand-primary">
                From {formatRupees(item.product.minPricePaise)}
              </p>
            )}
          </Link>
        ))}
      </div>
    </section>
  );
}
