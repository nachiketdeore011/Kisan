'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ProductCard, type StorefrontProductCardData } from '@/components/storefront/product-card';
import { RecentlyViewedStrip } from '@/components/storefront/recently-viewed-strip';
import { commerceRequest } from '@/lib/commerce-api';

interface CategoryRow {
  id: string;
  name: string;
  slug: string;
  productCount: number;
}

export default function ProductsPage() {
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [products, setProducts] = useState<StorefrontProductCardData[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'newest' | 'price_asc' | 'price_desc' | 'name_asc'>('newest');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadProducts = useCallback(
    async (opts: { q: string; cat: string; s: string; stock: boolean }) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (opts.q.trim()) params.set('search', opts.q.trim());
        if (opts.cat) params.set('category', opts.cat);
        if (opts.s) params.set('sort', opts.s);
        if (opts.stock) params.set('inStockOnly', 'true');
        const data = await commerceRequest<{ items: StorefrontProductCardData[]; total: number }>(
          `/api/v1/catalogue/products?${params.toString()}`,
        );
        setProducts(data.items);
        setTotal(data.total);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Unable to load catalogue');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void commerceRequest<CategoryRow[]>('/api/v1/catalogue/categories')
        .then(setCategories)
        .catch(() => setCategories([]));
      void loadProducts({ q: '', cat: '', s: 'newest', stock: false });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadProducts]);

  return (
    <div className="mx-auto max-w-7xl space-y-10 px-4 py-12 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-brand-secondary uppercase">
            Shop Catalogue
          </p>
          <h1 className="mt-1 font-display text-4xl font-medium text-text-primary">
            Natural Pantry Essentials
          </h1>
          <p className="mt-1 text-sm text-text-secondary">
            {total} published product{total === 1 ? '' : 's'} · live batch-verified availability.
          </p>
        </div>
        <Link
          href="/search"
          className="text-sm font-medium text-brand-primary underline underline-offset-4"
        >
          Advanced Search &amp; Filters
        </Link>
      </header>

      {/* Filters toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={selectedCategory === ''}
            onClick={() => {
              setSelectedCategory('');
              void loadProducts({ q: search, cat: '', s: sort, stock: inStockOnly });
            }}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
              selectedCategory === ''
                ? 'border-brand-primary bg-brand-primary text-brand-primary-foreground'
                : 'border-border bg-surface text-text-secondary hover:border-brand-primary'
            }`}
          >
            All Categories
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              aria-pressed={selectedCategory === cat.slug}
              onClick={() => {
                setSelectedCategory(cat.slug);
                void loadProducts({ q: search, cat: cat.slug, s: sort, stock: inStockOnly });
              }}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                selectedCategory === cat.slug
                  ? 'border-brand-primary bg-brand-primary text-brand-primary-foreground'
                  : 'border-border bg-surface text-text-secondary hover:border-brand-primary'
              }`}
            >
              {cat.name} ({cat.productCount})
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="product-search" className="sr-only">
            Search products
          </label>
          <input
            id="product-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void loadProducts({
                  q: search,
                  cat: selectedCategory,
                  s: sort,
                  stock: inStockOnly,
                });
              }
            }}
            placeholder="Filter by keyword..."
            className="rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm"
          />
          <label className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
            <input
              type="checkbox"
              checked={inStockOnly}
              onChange={(e) => {
                const next = e.target.checked;
                setInStockOnly(next);
                void loadProducts({ q: search, cat: selectedCategory, s: sort, stock: next });
              }}
            />
            In stock only
          </label>
          <label htmlFor="product-sort" className="sr-only">
            Sort products
          </label>
          <select
            id="product-sort"
            name="sort"
            value={sort}
            onChange={(e) => {
              const next = e.target.value as typeof sort;
              setSort(next);
              void loadProducts({ q: search, cat: selectedCategory, s: next, stock: inStockOnly });
            }}
            className="rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm"
          >
            <option value="newest">Newest</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="name_asc">Name: A to Z</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-error/20 bg-error-surface px-4 py-3 text-sm text-error">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((k) => (
            <div
              key={k}
              className="h-80 animate-pulse rounded-lg border border-border bg-surface-cream"
            />
          ))}
        </div>
      ) : products.length > 0 ? (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      ) : (
        <div className="rounded-lg border border-dashed border-border-strong bg-surface p-10 text-center text-sm text-text-secondary">
          No published products match your current filters.
        </div>
      )}

      <RecentlyViewedStrip />
    </div>
  );
}
