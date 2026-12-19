export interface SiteConfig {
  brandName: string;
  brandTagline: string;
  brandMarkLabel: string;
  description: string;
  siteUrl: string;
}

/**
 * Configurable site identity using temporary text placeholders until the
 * official company brand name and logo are finalized.
 */
export const siteConfig: SiteConfig = {
  brandName: process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || '[Company Brand Name]',
  brandTagline:
    process.env.NEXT_PUBLIC_BRAND_TAGLINE?.trim() ||
    'Single-Company Indian Natural Foods Storefront',
  brandMarkLabel: process.env.NEXT_PUBLIC_BRAND_MARK?.trim() || '[BRAND]',
  description:
    'Company-owned direct-to-consumer digital storefront foundation for natural Indian pantry staples.',
  siteUrl: (process.env.NEXT_PUBLIC_SITE_URL?.trim() || 'http://localhost:3000').replace(/\/+$/, ''),
};
