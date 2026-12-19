import Link from 'next/link';
import { siteConfig } from '@/lib/site-config';

export function BrandPlaceholder() {
  return (
    <Link
      href="/"
      className="inline-flex items-center gap-3 rounded-md py-1 text-text-primary transition-opacity hover:opacity-85"
    >
      <span
        aria-hidden="true"
        className="inline-flex items-center justify-center rounded-sm border border-brand-primary/25 bg-brand-primary px-2.5 py-1 text-xs font-semibold tracking-wider text-brand-primary-foreground"
      >
        {siteConfig.brandMarkLabel}
      </span>
      <span className="font-display text-lg font-semibold tracking-tight sm:text-xl">
        {siteConfig.brandName}
      </span>
    </Link>
  );
}
