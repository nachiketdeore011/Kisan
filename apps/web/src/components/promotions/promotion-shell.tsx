'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { StatusPill } from '@/components/business/b2b-shell';
import { getStoredToken, PromotionApiError, setStoredToken } from '@/lib/promotion-api';

const CUSTOMER_LINKS = [
  { href: '/offers', label: 'Active Offers' },
  { href: '/cart', label: 'Shopping Cart' },
  { href: '/business/cart', label: 'B2B Cart' },
];

const ADMIN_LINKS = [
  { href: '/admin/promotions', label: 'Campaigns & Analytics' },
  { href: '/admin/promotions/coupons', label: 'Coupons & Limits' },
];

export { StatusPill };

export function PromotionErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const parsed =
    error instanceof PromotionApiError
      ? error
      : error instanceof Error
        ? { message: error.message, code: 'ERROR', details: [] }
        : { message: 'An unexpected error occurred', code: 'ERROR', details: [] };

  return (
    <div
      role="alert"
      className="rounded-lg border border-error/30 bg-error-surface px-4 py-3 text-sm text-error"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
        <span>{parsed.message}</span>
        <span className="font-mono text-xs opacity-80">{parsed.code}</span>
      </div>
      {parsed.details.length > 0 && (
        <ul className="mt-1 list-disc pl-5 text-xs">
          {parsed.details.map((d, i) => (
            <li key={`${d.field}-${i}`}>
              <strong>{d.field}:</strong> {d.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PromotionPortalShell({
  scope,
  title,
  subtitle,
  children,
}: {
  scope: 'customer' | 'admin';
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const links = scope === 'customer' ? CUSTOMER_LINKS : ADMIN_LINKS;
  const [tokenInput, setTokenInput] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTokenInput(getStoredToken(scope));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [scope]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 rounded-xl border border-border bg-surface p-6 shadow-sm">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-brand-secondary">
              {scope === 'customer' ? 'KISAN Storefront Offers' : 'KISAN Promotions Governance'}
            </p>
            <h1 className="mt-1 font-display text-2xl font-semibold text-text-primary sm:text-3xl">
              {title}
            </h1>
            <p className="mt-1 text-sm text-text-secondary">{subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-cream p-3">
            <label
              htmlFor={`promo-token-${scope}`}
              className="text-xs font-medium text-text-secondary"
            >
              {scope === 'customer' ? 'Customer Token' : 'Staff / Admin Token'}
            </label>
            <input
              id={`promo-token-${scope}`}
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste session token..."
              className="w-48 rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => {
                setStoredToken(scope, tokenInput);
                setSaved(true);
                window.setTimeout(() => setSaved(false), 2000);
              }}
              className="rounded-md bg-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
            >
              {saved ? 'Applied' : 'Apply Token'}
            </button>
          </div>
        </div>

        <nav
          aria-label="Promotions navigation"
          className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4"
        >
          {links.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${
                  active
                    ? 'bg-brand-primary text-brand-primary-foreground'
                    : 'bg-surface-cream text-text-secondary hover:bg-surface-muted hover:text-text-primary'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </div>

      {children}
    </div>
  );
}
