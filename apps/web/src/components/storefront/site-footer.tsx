'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLocale } from '@/lib/i18n';
import { siteConfig } from '@/lib/site-config';

export function SiteFooter() {
  const pathname = usePathname();
  const { t } = useLocale();
  if (pathname?.startsWith('/admin')) {
    return null;
  }

  return (
    <footer className="border-t border-border bg-surface-cream text-text-secondary">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:grid-cols-2 sm:px-6 lg:grid-cols-4 lg:px-8">
        <div className="space-y-3">
          <p className="font-display text-lg font-semibold text-text-primary">
            {siteConfig.brandName}
          </p>
          <p className="text-sm leading-relaxed">
            Company-owned direct-to-consumer natural foods storefront. All products are sourced,
            packed, and fulfilled directly without third-party marketplace vendors.
          </p>
        </div>

        <div className="space-y-2.5 text-sm">
          <h3 className="font-sans text-xs font-semibold tracking-wider text-text-primary uppercase">
            {t('footer.shop')}
          </h3>
          <ul className="space-y-2">
            <li><Link href="/products" className="hover:text-brand-primary">{t('footer.allProducts')}</Link></li>
            <li><Link href="/search" className="hover:text-brand-primary">{t('footer.search')}</Link></li>
            <li><Link href="/offers" className="hover:text-brand-primary">{t('footer.offers')}</Link></li>
            <li><Link href="/business" className="hover:text-brand-primary">{t('footer.b2b')}</Link></li>
          </ul>
        </div>

        <div className="space-y-2.5 text-sm">
          <h3 className="font-sans text-xs font-semibold tracking-wider text-text-primary uppercase">
            {t('footer.care')}
          </h3>
          <ul className="space-y-2">
            <li><Link href="/account" className="hover:text-brand-primary">{t('footer.account')}</Link></li>
            <li><Link href="/orders" className="hover:text-brand-primary">{t('footer.orders')}</Link></li>
            <li><Link href="/wishlist" className="hover:text-brand-primary">{t('footer.wishlist')}</Link></li>
            <li><Link href="/contact" className="hover:text-brand-primary">{t('footer.support')}</Link></li>
          </ul>
        </div>

        <div className="space-y-2.5 text-sm">
          <h3 className="font-sans text-xs font-semibold tracking-wider text-text-primary uppercase">
            {t('footer.company')}
          </h3>
          <ul className="space-y-2">
            <li><Link href="/our-story" className="hover:text-brand-primary">{t('footer.story')}</Link></li>
            <li><Link href="/contact#shipping" className="hover:text-brand-primary">{t('footer.shipping')}</Link></li>
            <li><Link href="/contact#returns" className="hover:text-brand-primary">{t('footer.returns')}</Link></li>
            <li><Link href="/admin" className="hover:text-brand-primary">{t('footer.admin')}</Link></li>
          </ul>
        </div>
      </div>

      <div className="border-t border-border">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-5 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p>{siteConfig.brandName} · Official Single-Vendor Storefront</p>
          <p>Contact details &amp; GST registration shown once verified in company configuration.</p>
        </div>
      </div>
    </footer>
  );
}
