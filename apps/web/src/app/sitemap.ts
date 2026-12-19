import type { MetadataRoute } from 'next';
import { siteConfig } from '@/lib/site-config';

interface SitemapProduct {
  slug?: string;
  updatedAt?: string;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const publicRoutes = [
    '',
    '/products',
    '/search',
    '/offers',
    '/our-story',
    '/contact',
    '/privacy',
    '/terms',
    '/refund-policy',
  ];
  const entries: MetadataRoute.Sitemap = publicRoutes.map((route) => ({
    url: `${siteConfig.siteUrl}${route}`,
    lastModified: new Date(),
    changeFrequency: route === '' ? 'daily' : 'weekly',
    priority: route === '' ? 1 : 0.7,
  }));

  const apiOrigin = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '');
  if (apiOrigin) {
    try {
      const response = await fetch(`${apiOrigin}/api/v1/catalogue/products?limit=100`, {
        next: { revalidate: 3600 },
      });
      if (response.ok) {
        const payload = (await response.json()) as { items?: SitemapProduct[] };
        for (const product of payload.items ?? []) {
          if (!product.slug) continue;
          entries.push({
            url: `${siteConfig.siteUrl}/products/${encodeURIComponent(product.slug)}`,
            lastModified: product.updatedAt ? new Date(product.updatedAt) : new Date(),
            changeFrequency: 'weekly',
            priority: 0.8,
          });
        }
      }
    } catch {
      // Static public routes remain available if the catalogue API is offline.
    }
  }

  return entries;
}
