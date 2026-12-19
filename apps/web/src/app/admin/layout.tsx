'use client';

import type { ReactNode } from 'react';
import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { siteConfig } from '@/lib/site-config';

const ADMIN_NAV = [
  { href: '/admin', label: 'Overview' },
  { href: '/admin/analytics', label: 'Analytics' },
  { href: '/admin/forecasting', label: 'Forecasting' },
  { href: '/admin/content', label: 'CMS Content' },
  { href: '/admin/localization', label: 'Localization' },
  { href: '/admin/catalogue', label: 'Catalogue' },
  { href: '/admin/inventory', label: 'Inventory & Alerts' },
  { href: '/admin/orders', label: 'Orders' },
  { href: '/admin/business', label: 'Business (B2B)' },
  { href: '/admin/promotions', label: 'Promotions' },
  { href: '/admin/reviews', label: 'Review Moderation' },
];

export default function AdminLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  useEffect(() => {
    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.name = 'robots';
      document.head.appendChild(robots);
    }
    robots.content = 'noindex,nofollow';
    return () => {
      robots?.remove();
    };
  }, []);

  return (
    <div className="flex min-h-dvh bg-background">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-brand-primary text-brand-primary-foreground lg:flex">
        <div className="border-b border-brand-primary-foreground/15 px-6 py-5">
          <Link href="/" className="font-display text-lg font-semibold tracking-tight">
            {siteConfig.brandName}
          </Link>
          <p className="mt-0.5 text-[11px] tracking-widest uppercase opacity-75">
            Admin Console
          </p>
        </div>
        <nav aria-label="Admin navigation" className="flex-1 space-y-1 p-4">
          {ADMIN_NAV.map((item) => {
            const active =
              item.href === '/admin'
                ? pathname === '/admin'
                : pathname?.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`block rounded-md px-3.5 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? 'bg-brand-primary-foreground text-brand-primary'
                    : 'text-brand-primary-foreground/85 hover:bg-brand-primary-foreground/10'
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-brand-primary-foreground/15 p-4 text-xs opacity-75">
          <Link href="/" className="underline underline-offset-2">
            &larr; Return to Storefront
          </Link>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3 text-sm">
            <span className="font-display font-semibold text-brand-primary lg:hidden">Admin</span>
            <span className="hidden text-text-secondary sm:inline">
              Unified Operations Console — Backend RBAC Enforced
            </span>
          </div>
          <div className="flex gap-3 text-xs">
            <Link href="/products" className="underline text-text-secondary hover:text-brand-primary">
              View Storefront
            </Link>
          </div>
        </header>

        <nav className="flex gap-2 overflow-x-auto border-b border-border bg-surface-cream px-4 py-2 lg:hidden">
          {ADMIN_NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="whitespace-nowrap rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-text-primary"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex-1 p-4 sm:p-8">{children}</div>
      </div>
    </div>
  );
}
