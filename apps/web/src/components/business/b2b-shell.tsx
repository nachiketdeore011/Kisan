'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { BusinessApiError, getStoredToken, setStoredToken } from '@/lib/business-api';

const CUSTOMER_LINKS = [
  { href: '/business', label: 'Overview' },
  { href: '/business/register', label: 'Register' },
  { href: '/business/profile', label: 'Profile & Team' },
  { href: '/business/documents', label: 'Documents' },
  { href: '/business/catalogue', label: 'Wholesale Catalogue' },
  { href: '/business/cart', label: 'B2B Cart' },
  { href: '/business/checkout', label: 'Checkout' },
  { href: '/business/orders', label: 'Orders' },
];

const ADMIN_LINKS = [
  { href: '/admin/business', label: 'B2B Admin Home' },
  { href: '/admin/business/applications', label: 'Applications' },
  { href: '/admin/business/pricing', label: 'Wholesale Pricing' },
  { href: '/admin/business/accounts', label: 'Accounts & Controls' },
];

export function StatusPill({ status }: { status?: string | null }) {
  const value = status ?? 'UNKNOWN';
  const tone =
    value === 'APPROVED' || value === 'ACTIVE' || value === 'VERIFIED' || value === 'CONFIRMED'
      ? 'bg-success-surface text-success border-success/25'
      : value === 'REJECTED' || value === 'SUSPENDED' || value === 'CANCELLED'
        ? 'bg-error-surface text-error border-error/25'
        : 'bg-warning-surface text-warning border-warning/25';

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide ${tone}`}
    >
      {value.replaceAll('_', ' ')}
    </span>
  );
}

export function ApiErrorBanner({ error }: { error: unknown }) {
  if (!error) return null;
  const parsed =
    error instanceof BusinessApiError
      ? error
      : error instanceof Error
        ? { message: error.message, code: 'ERROR', statusCode: 0, details: [] }
        : { message: 'An unexpected error occurred', code: 'ERROR', statusCode: 0, details: [] };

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
        <ul className="mt-2 list-disc pl-5 text-xs">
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

export function B2bPortalShell({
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
  const [tokenSaved, setTokenSaved] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTokenInput(getStoredToken(scope));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [scope]);

  const handleSaveToken = () => {
    setStoredToken(scope, tokenInput);
    setTokenSaved(true);
    setTimeout(() => setTokenSaved(false), 2000);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 rounded-xl border border-border bg-surface p-6 shadow-sm">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-brand-secondary">
              {scope === 'customer'
                ? 'KISAN B2B Buyer Portal'
                : 'KISAN B2B Operations & Pricing Admin'}
            </p>
            <h1 className="mt-1 font-display text-2xl font-semibold text-text-primary sm:text-3xl">
              {title}
            </h1>
            <p className="mt-1 text-sm text-text-secondary">{subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-cream p-3">
            <label htmlFor={`token-${scope}`} className="text-xs font-medium text-text-secondary">
              {scope === 'customer' ? 'Customer Bearer Token' : 'Staff / Admin Bearer Token'}
            </label>
            <input
              id={`token-${scope}`}
              type="password"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="Paste session token..."
              className="w-48 rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-xs text-text-primary focus:border-brand-primary focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveToken}
              className="rounded-md bg-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary-foreground transition hover:bg-brand-primary-hover"
            >
              {tokenSaved ? 'Applied' : 'Apply Token'}
            </button>
          </div>
        </div>

        <nav
          aria-label="B2B portal navigation"
          className="mt-5 flex flex-wrap gap-2 border-t border-border pt-4"
        >
          {links.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== '/business' &&
                item.href !== '/admin/business' &&
                pathname.startsWith(item.href));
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
