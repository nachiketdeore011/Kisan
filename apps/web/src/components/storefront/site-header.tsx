'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { BrandPlaceholder } from '@/components/ui/brand-placeholder';
import { commerceRequest } from '@/lib/commerce-api';
import { type SupportedLocale, useLocale } from '@/lib/i18n';

interface SuggestionsPayload {
  categories: Array<{ id: string; name: string; slug: string }>;
  products: Array<{ id: string; name: string; slug: string; category: { name: string } }>;
  popularQueries: Array<{ query: string; count: number }>;
}

const NAV_LINKS = [
  { href: '/products', key: 'nav.shop' },
  { href: '/offers', key: 'nav.offers' },
  { href: '/business', key: 'nav.business' },
  { href: '/our-story', key: 'nav.story' },
  { href: '/contact', key: 'nav.support' },
];

export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { locale, setLocale, t } = useLocale();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<SuggestionsPayload | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const isAdminRoute = pathname?.startsWith('/admin');

  useEffect(() => {
    if (!searchOpen) return;
    const focusTimer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(focusTimer);
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    const timer = window.setTimeout(() => {
      const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
      void commerceRequest<SuggestionsPayload>(`/api/v1/search/suggestions${qs}`)
        .then((res) => setSuggestions(res))
        .catch(() => setSuggestions(null));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, searchOpen]);

  if (isAdminRoute) {
    return null;
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    setSearchOpen(false);
    setMobileOpen(false);
    router.push(q ? `/search?q=${encodeURIComponent(q)}` : '/search');
  }

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileOpen}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-border text-text-primary hover:bg-surface-cream lg:hidden"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              {mobileOpen ? (
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              ) : (
                <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
              )}
            </svg>
          </button>
          <BrandPlaceholder />
        </div>

        <nav aria-label="Main navigation" className="hidden items-center gap-7 lg:flex">
          {NAV_LINKS.map((link) => {
            const active = pathname === link.href || pathname?.startsWith(`${link.href}/`);
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`text-sm tracking-wide transition-colors ${
                  active
                    ? 'font-semibold text-brand-primary'
                    : 'font-medium text-text-secondary hover:text-brand-primary'
                }`}
              >
                {t(link.key)}
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 sm:gap-3">
          <select
            aria-label="Select language"
            value={locale}
            onChange={(e) => setLocale(e.target.value as SupportedLocale)}
            className="hidden rounded-full border border-border bg-background px-2 py-1 text-xs font-medium text-text-secondary sm:block"
          >
            <option value="en">EN</option>
            <option value="mr">मराठी</option>
            <option value="hi">हिन्दी</option>
          </select>
          <button
            type="button"
            onClick={() => setSearchOpen((prev) => !prev)}
            aria-label="Search products"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-background px-3 text-xs font-medium text-text-secondary transition-colors hover:border-brand-primary hover:text-brand-primary"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" strokeLinecap="round" />
            </svg>
            <span className="hidden sm:inline">{t('nav.search')}</span>
          </button>
          <Link
            href="/wishlist"
            className="hidden rounded-full px-2.5 py-1.5 text-xs font-medium text-text-secondary hover:bg-surface-cream hover:text-brand-primary sm:inline-flex"
          >
            {t('nav.wishlist')}
          </Link>
          <Link
            href="/account"
            className="hidden rounded-full px-2.5 py-1.5 text-xs font-medium text-text-secondary hover:bg-surface-cream hover:text-brand-primary sm:inline-flex"
          >
            {t('nav.account')}
          </Link>
          <Link
            href="/cart"
            className="hidden items-center rounded-full bg-brand-primary px-3.5 py-1.5 text-xs font-medium text-brand-primary-foreground transition-colors hover:bg-brand-primary-hover sm:inline-flex"
          >
            {t('nav.cart')}
          </Link>
        </div>
      </div>

      {searchOpen && (
        <div className="border-t border-border bg-surface">
          <div className="mx-auto max-w-3xl px-4 py-4 sm:px-6">
            <form onSubmit={submitSearch} className="flex items-center gap-2">
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search oils, ghee, jaggery, pink salt, SKUs..."
                aria-label="Search catalogue"
                className="w-full rounded-md border border-border-strong bg-background px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-secondary/70"
              />
              <button
                type="submit"
                className="rounded-md bg-brand-primary px-4 py-2.5 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
              >
                Search
              </button>
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="rounded-md border border-border px-3 py-2.5 text-sm text-text-secondary hover:bg-surface-cream"
              >
                Close
              </button>
            </form>

            {suggestions && (
              <div className="mt-4 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-2">
                <div>
                  <p className="mb-2 text-xs font-semibold tracking-wider text-text-secondary uppercase">
                    Products
                  </p>
                  <ul className="space-y-1.5">
                    {suggestions.products.map((p) => (
                      <li key={p.id}>
                        <Link
                          href={`/products/${p.slug}`}
                          onClick={() => setSearchOpen(false)}
                          className="flex items-center justify-between rounded px-2 py-1 hover:bg-surface-cream"
                        >
                          <span className="font-medium text-text-primary">{p.name}</span>
                          <span className="text-xs text-text-secondary">{p.category.name}</span>
                        </Link>
                      </li>
                    ))}
                    {suggestions.products.length === 0 && (
                      <li className="px-2 text-xs text-text-secondary">
                        Type at least 2 characters to see matching products.
                      </li>
                    )}
                  </ul>
                </div>
                <div>
                  <p className="mb-2 text-xs font-semibold tracking-wider text-text-secondary uppercase">
                    Categories
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {suggestions.categories.map((c) => (
                      <Link
                        key={c.id}
                        href={`/search?category=${encodeURIComponent(c.slug)}`}
                        onClick={() => setSearchOpen(false)}
                        className="rounded-full border border-border bg-background px-3 py-1 text-xs text-text-primary hover:border-brand-primary"
                      >
                        {c.name}
                      </Link>
                    ))}
                  </div>
                  {suggestions.popularQueries.length > 0 && (
                    <div className="mt-3">
                      <p className="mb-1.5 text-xs font-semibold tracking-wider text-text-secondary uppercase">
                        Popular Searches
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {suggestions.popularQueries.map((pq) => (
                          <Link
                            key={pq.query}
                            href={`/search?q=${encodeURIComponent(pq.query)}`}
                            onClick={() => setSearchOpen(false)}
                            className="rounded-full bg-surface-cream px-2.5 py-0.5 text-xs text-text-secondary hover:text-brand-primary"
                          >
                            {pq.query}
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {mobileOpen && (
        <nav aria-label="Mobile navigation" className="border-t border-border bg-surface lg:hidden">
          <div className="mx-auto flex max-w-7xl flex-col gap-1 px-4 py-3">
            <label className="flex items-center justify-between px-3 py-2 text-sm text-text-secondary">
              <span>Language</span>
              <select
                aria-label="Select language"
                value={locale}
                onChange={(e) => setLocale(e.target.value as SupportedLocale)}
                className="rounded-md border border-border bg-background px-2 py-1 text-sm"
              >
                <option value="en">English</option>
                <option value="mr">मराठी</option>
                <option value="hi">हिन्दी</option>
              </select>
            </label>
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2 text-sm font-medium text-text-primary hover:bg-surface-cream"
              >
                {t(link.key)}
              </Link>
            ))}
            <div className="mt-2 flex gap-2 border-t border-border pt-2">
              <Link
                href="/wishlist"
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2 text-sm text-text-secondary hover:bg-surface-cream"
              >
                Wishlist
              </Link>
              <Link
                href="/orders"
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2 text-sm text-text-secondary hover:bg-surface-cream"
              >
                Orders
              </Link>
              <Link
                href="/account"
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2 text-sm text-text-secondary hover:bg-surface-cream"
              >
                Account
              </Link>
              <Link
                href="/cart"
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2 text-sm text-text-secondary hover:bg-surface-cream"
              >
                Cart
              </Link>
              <Link
                href="/admin"
                onClick={() => setMobileOpen(false)}
                className="rounded-md px-3 py-2 text-sm text-text-secondary hover:bg-surface-cream"
              >
                Admin
              </Link>
            </div>
          </div>
        </nav>
      )}
    </header>
  );
}
