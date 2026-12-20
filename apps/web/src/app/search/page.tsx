'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ProductCard, type StorefrontProductCardData } from '@/components/storefront/product-card';
import { commerceRequest } from '@/lib/commerce-api';

interface SearchFiltersPayload {
  categories: Array<{ id: string; name: string; slug: string }>;
  packageSizes: string[];
  priceRangePaise: { min: number; max: number };
}

function SearchContent() {
  const searchParams = useSearchParams();
  const [q, setQ] = useState(() => searchParams.get('q') ?? '');
  const [category, setCategory] = useState(() => searchParams.get('category') ?? '');
  const [packageSize, setPackageSize] = useState('');
  const [availability, setAvailability] = useState<'all' | 'in_stock'>('all');
  const [sort, setSort] = useState(() => searchParams.get('sort') ?? 'relevance');
  const [filters, setFilters] = useState<SearchFiltersPayload | null>(null);
  const [results, setResults] = useState<StorefrontProductCardData[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const runSearch = useCallback(
    async (opts: {
      q: string;
      category: string;
      packageSize: string;
      availability: string;
      sort: string;
    }) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (opts.q.trim()) params.set('q', opts.q.trim());
        if (opts.category) params.set('category', opts.category);
        if (opts.packageSize) params.set('packageSize', opts.packageSize);
        if (opts.availability === 'in_stock') params.set('availability', 'in_stock');
        if (opts.sort) params.set('sort', opts.sort);

        const data = await commerceRequest<{ total: number; items: StorefrontProductCardData[] }>(
          `/api/v1/search/products?${params.toString()}`,
        );
        setResults(data.items);
        setTotal(data.total);

        if (opts.q.trim().length >= 2) {
          void commerceRequest('/api/v1/search/events', {
            method: 'POST',
            body: JSON.stringify({
              eventType: 'QUERY',
              query: opts.q.trim(),
              resultCount: data.total,
              categoryFilter: opts.category || undefined,
            }),
          }).catch(() => undefined);
        }
      } catch {
        setResults([]);
        setTotal(0);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void commerceRequest<SearchFiltersPayload>('/api/v1/search/filters')
        .then(setFilters)
        .catch(() => setFilters(null));
      void runSearch({ q, category, packageSize, availability, sort });
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runSearch]);

  function clearFilters() {
    setQ('');
    setCategory('');
    setPackageSize('');
    setAvailability('all');
    setSort('relevance');
    void runSearch({
      q: '',
      category: '',
      packageSize: '',
      availability: 'all',
      sort: 'relevance',
    });
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-12 sm:px-6 lg:px-8">
      <header className="space-y-4 border-b border-border pb-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold tracking-[0.2em] text-brand-secondary uppercase">
              Search &amp; Discovery
            </p>
            <h1 className="mt-1 font-display text-3xl font-medium text-text-primary sm:text-4xl">
              {q.trim() ? `Results for “${q.trim()}”` : 'Search Catalogue'}
            </h1>
            <p className="mt-1 text-sm text-text-secondary">
              {total} matching published product{total === 1 ? '' : 's'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((v) => !v)}
            className="rounded-md border border-border-strong px-3.5 py-2 text-xs font-medium lg:hidden"
          >
            {mobileFiltersOpen ? 'Hide Filters' : 'Show Filters'}
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch({ q, category, packageSize, availability, sort });
          }}
          className="flex flex-wrap gap-3"
        >
          <label htmlFor="catalogue-search" className="sr-only">
            Search catalogue
          </label>
          <input
            id="catalogue-search"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by product, category, or SKU..."
            className="w-full max-w-md rounded-md border border-border-strong bg-surface px-4 py-2.5 text-sm"
          />
          <label htmlFor="catalogue-sort" className="sr-only">
            Sort search results
          </label>
          <select
            id="catalogue-sort"
            name="sort"
            value={sort}
            onChange={(e) => {
              const next = e.target.value;
              setSort(next);
              void runSearch({ q, category, packageSize, availability, sort: next });
            }}
            className="rounded-md border border-border-strong bg-surface px-3 py-2.5 text-sm"
          >
            <option value="relevance">Relevance</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="newest">Newest</option>
            <option value="name_asc">Name: A–Z</option>
          </select>
          <button
            type="submit"
            className="rounded-full bg-brand-primary px-6 py-2.5 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
          >
            Search
          </button>
          {(q || category || packageSize || availability === 'in_stock') && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-medium text-text-secondary underline"
            >
              Clear all
            </button>
          )}
        </form>
      </header>

      <div className="grid gap-8 lg:grid-cols-12">
        <aside
          className={`space-y-6 rounded-xl border border-border bg-surface p-5 lg:col-span-3 lg:block ${
            mobileFiltersOpen ? 'block' : 'hidden'
          }`}
        >
          <div className="space-y-2">
            <label
              htmlFor="search-category"
              className="block text-xs font-semibold tracking-wider text-text-primary uppercase"
            >
              Category
            </label>
            <select
              id="search-category"
              name="category"
              value={category}
              onChange={(e) => {
                const next = e.target.value;
                setCategory(next);
                void runSearch({ q, category: next, packageSize, availability, sort });
              }}
              className="w-full rounded-md border border-border-strong bg-background px-3 py-2 text-sm"
            >
              <option value="">All Categories</option>
              {filters?.categories.map((c) => (
                <option key={c.id} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="search-package-size"
              className="block text-xs font-semibold tracking-wider text-text-primary uppercase"
            >
              Package Size
            </label>
            <select
              id="search-package-size"
              name="packageSize"
              value={packageSize}
              onChange={(e) => {
                const next = e.target.value;
                setPackageSize(next);
                void runSearch({ q, category, packageSize: next, availability, sort });
              }}
              className="w-full rounded-md border border-border-strong bg-background px-3 py-2 text-sm"
            >
              <option value="">Any Size</option>
              {filters?.packageSizes.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <h2 className="text-xs font-semibold tracking-wider text-text-primary uppercase">
              Availability
            </h2>
            <label className="flex items-center gap-2 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={availability === 'in_stock'}
                onChange={(e) => {
                  const next = e.target.checked ? 'in_stock' : 'all';
                  setAvailability(next);
                  void runSearch({ q, category, packageSize, availability: next, sort });
                }}
              />
              In stock only
            </label>
          </div>
        </aside>

        <section className="lg:col-span-9">
          {loading ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((k) => (
                <div
                  key={k}
                  className="h-72 animate-pulse rounded-lg border border-border bg-surface-cream"
                />
              ))}
            </div>
          ) : results.length > 0 ? (
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {results.map((item) => (
                <ProductCard key={item.id} product={item} />
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border-strong bg-surface p-10 text-center text-sm text-text-secondary">
              No published products matched your search. Try broadening your keywords or clearing
              filters.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export default function SearchPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-6 py-12 text-sm text-text-secondary">
          Loading search...
        </div>
      }
    >
      <SearchContent />
    </Suspense>
  );
}
