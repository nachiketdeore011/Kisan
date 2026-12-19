'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ProductCard, type StorefrontProductCardData } from '@/components/storefront/product-card';
import { RecentlyViewedStrip } from '@/components/storefront/recently-viewed-strip';
import { commerceRequest } from '@/lib/commerce-api';
import { siteConfig } from '@/lib/site-config';

interface CategoryTile {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  productCount: number;
}

interface ActiveOffer {
  campaignId: string;
  name: string;
  customerDescription: string;
}

export default function HomePage() {
  const [categories, setCategories] = useState<CategoryTile[]>([]);
  const [featured, setFeatured] = useState<StorefrontProductCardData[]>([]);
  const [latest, setLatest] = useState<StorefrontProductCardData[]>([]);
  const [offers, setOffers] = useState<ActiveOffer[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void Promise.allSettled([
        commerceRequest<CategoryTile[]>('/api/v1/catalogue/categories'),
        commerceRequest<{ items: StorefrontProductCardData[] }>(
          '/api/v1/catalogue/products?featured=true&limit=4',
        ),
        commerceRequest<{ items: StorefrontProductCardData[] }>(
          '/api/v1/catalogue/products?sort=newest&limit=4',
        ),
        commerceRequest<{ items: ActiveOffer[] }>('/api/v1/promotions/active'),
      ]).then(([catRes, featRes, latRes, offRes]) => {
        if (catRes.status === 'fulfilled') setCategories(catRes.value.slice(0, 6));
        if (featRes.status === 'fulfilled') setFeatured(featRes.value.items);
        if (latRes.status === 'fulfilled') setLatest(latRes.value.items);
        if (offRes.status === 'fulfilled') setOffers(offRes.value.items.slice(0, 2));
        setLoading(false);
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div>
      {/* Editorial Hero */}
      <section className="border-b border-border bg-surface-cream">
        <div className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-16 sm:px-6 sm:py-24 lg:grid-cols-12 lg:px-8">
          <div className="space-y-6 lg:col-span-7">
            <p className="text-xs font-semibold tracking-[0.22em] text-brand-secondary uppercase">
              Direct-to-Consumer Pantry
            </p>
            <h1 className="font-display text-4xl leading-tight font-medium text-text-primary sm:text-5xl lg:text-6xl">
              Everyday natural essentials, sourced &amp; packed directly by {siteConfig.brandName}.
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-text-secondary sm:text-lg">
              Explore cold-pressed oils, cow ghee, organic jaggery (Sendriya Gul), and natural pink
              salt—sold directly by one company with batch-tracked stock and transparent pricing.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/products"
                className="inline-flex items-center rounded-full bg-brand-primary px-6 py-3 text-sm font-medium text-brand-primary-foreground transition-colors hover:bg-brand-primary-hover"
              >
                Shop the Pantry
              </Link>
              <Link
                href="/search"
                className="inline-flex items-center rounded-full border border-border-strong bg-surface px-6 py-3 text-sm font-medium text-text-primary transition-colors hover:border-brand-primary hover:text-brand-primary"
              >
                Browse Categories &amp; Search
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-xl border border-border bg-surface p-8 sm:p-10 space-y-6">
              <p className="text-xs font-semibold tracking-[0.18em] text-brand-primary uppercase">
                How We Operate
              </p>
              <dl className="space-y-4 text-sm">
                <div className="border-b border-border pb-4">
                  <dt className="font-display text-base font-medium text-text-primary">
                    Single-Vendor Accountability
                  </dt>
                  <dd className="mt-1 text-text-secondary">
                    Every jar and bottle is fulfilled directly from company-managed warehouses with
                    no independent marketplace sellers.
                  </dd>
                </div>
                <div className="border-b border-border pb-4">
                  <dt className="font-display text-base font-medium text-text-primary">
                    Batch &amp; Inspection Traceability
                  </dt>
                  <dd className="mt-1 text-text-secondary">
                    Stock availability reflects inspected, unexpired, released inventory allocated
                    by FEFO at checkout.
                  </dd>
                </div>
                <div>
                  <dt className="font-display text-base font-medium text-text-primary">
                    Verified Claims Only
                  </dt>
                  <dd className="mt-1 text-text-secondary">
                    Certifications and organic designations appear only when backed by active,
                    verified documentation. Mineral salts are not labelled organic.
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl space-y-16 px-4 py-16 sm:px-6 lg:px-8">
        {/* Category Discovery */}
        <section className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-semibold tracking-[0.18em] text-brand-secondary uppercase">
                Categories
              </p>
              <h2 className="mt-1 font-display text-3xl font-medium text-text-primary">
                Shop by Pantry Essential
              </h2>
            </div>
            <Link
              href="/products"
              className="text-sm font-medium text-brand-primary underline underline-offset-4"
            >
              View full catalogue
            </Link>
          </div>

          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((k) => (
                <div key={k} className="h-32 animate-pulse rounded-lg border border-border bg-surface-cream" />
              ))}
            </div>
          ) : categories.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {categories.map((cat) => (
                <Link
                  key={cat.id}
                  href={`/search?category=${encodeURIComponent(cat.slug)}`}
                  className="group rounded-lg border border-border bg-surface p-6 transition-colors hover:border-brand-primary"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-display text-xl font-medium text-text-primary group-hover:text-brand-primary">
                      {cat.name}
                    </h3>
                    <span className="rounded-full bg-surface-cream px-2.5 py-0.5 text-xs font-medium text-text-secondary">
                      {cat.productCount}
                    </span>
                  </div>
                  {cat.description && (
                    <p className="mt-2 line-clamp-2 text-sm text-text-secondary">
                      {cat.description}
                    </p>
                  )}
                </Link>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border-strong bg-surface p-8 text-sm text-text-secondary">
              Categories will appear here automatically once published in the catalogue admin console.
            </div>
          )}
        </section>

        {/* Featured Products */}
        {featured.length > 0 && (
          <section className="space-y-6">
            <div className="flex items-end justify-between">
              <div>
                <p className="text-xs font-semibold tracking-[0.18em] text-brand-secondary uppercase">
                  Featured Selection
                </p>
                <h2 className="mt-1 font-display text-3xl font-medium text-text-primary">
                  Curated by Our Team
                </h2>
              </div>
              <Link href="/products" className="text-sm font-medium text-brand-primary underline underline-offset-4">
                Shop all
              </Link>
            </div>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {featured.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </section>
        )}

        {/* New Arrivals */}
        {latest.length > 0 && (
          <section className="space-y-6">
            <div className="flex items-end justify-between">
              <div>
                <p className="text-xs font-semibold tracking-[0.18em] text-brand-secondary uppercase">
                  Latest Releases
                </p>
                <h2 className="mt-1 font-display text-3xl font-medium text-text-primary">
                  New Arrivals
                </h2>
              </div>
              <Link href="/search?sort=newest" className="text-sm font-medium text-brand-primary underline underline-offset-4">
                Browse newest
              </Link>
            </div>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {latest.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </section>
        )}

        {/* Active Offers (only when genuine offers exist) */}
        {offers.length > 0 && (
          <section className="rounded-xl border border-border bg-surface-cream p-8 sm:p-10">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold tracking-[0.18em] text-brand-primary uppercase">
                  Approved Promotions
                </p>
                <h2 className="mt-1 font-display text-2xl font-medium text-text-primary">
                  Current Storefront Offers
                </h2>
              </div>
              <Link
                href="/offers"
                className="rounded-full border border-brand-primary px-4 py-2 text-xs font-medium text-brand-primary hover:bg-brand-primary hover:text-brand-primary-foreground"
              >
                View all offers
              </Link>
            </div>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              {offers.map((offer) => (
                <div key={offer.campaignId} className="rounded-lg border border-border bg-surface p-5">
                  <h3 className="font-display text-lg font-medium text-text-primary">{offer.name}</h3>
                  <p className="mt-1 text-sm text-text-secondary">{offer.customerDescription}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Editorial B2B Introduction */}
        <section className="grid items-center gap-8 rounded-xl border border-border bg-surface p-8 sm:p-12 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-8">
            <p className="text-xs font-semibold tracking-[0.18em] text-brand-secondary uppercase">
              Wholesale &amp; Business Ordering
            </p>
            <h2 className="font-display text-3xl font-medium text-text-primary">
              Supplying retail stores, restaurants, and institutional buyers directly.
            </h2>
            <p className="text-sm leading-relaxed text-text-secondary sm:text-base">
              Register and verify your business profile to unlock approved wholesale pricing tiers,
              MOQ controls, and GST-compliant B2B invoicing—without middlemen.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 lg:col-span-4 lg:justify-end">
            <Link
              href="/business/register"
              className="rounded-full bg-brand-secondary px-5 py-2.5 text-sm font-medium text-brand-secondary-foreground hover:bg-brand-secondary-hover"
            >
              Register Business
            </Link>
            <Link
              href="/business"
              className="rounded-full border border-border-strong px-5 py-2.5 text-sm font-medium text-text-primary hover:border-brand-primary"
            >
              B2B Portal
            </Link>
          </div>
        </section>

        <RecentlyViewedStrip />
      </div>
    </div>
  );
}
