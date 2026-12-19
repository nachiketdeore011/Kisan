import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { AnnouncementBar } from '@/components/storefront/announcement-bar';
import { AiAssistantWidget } from '@/components/storefront/ai-assistant-widget';
import { SiteFooter } from '@/components/storefront/site-footer';
import { SiteHeader } from '@/components/storefront/site-header';
import { LocaleProvider } from '@/lib/i18n';
import { siteConfig } from '@/lib/site-config';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: `${siteConfig.brandName} | ${siteConfig.brandTagline}`,
    template: `%s | ${siteConfig.brandName}`,
  },
  description: siteConfig.description,
  applicationName: siteConfig.brandName,
  metadataBase: new URL(siteConfig.siteUrl),
  alternates: {
    canonical: '/',
  },
  openGraph: {
    type: 'website',
    locale: 'en_IN',
    url: '/',
    siteName: siteConfig.brandName,
    title: `${siteConfig.brandName} | ${siteConfig.brandTagline}`,
    description: siteConfig.description,
  },
  twitter: {
    card: 'summary',
    title: `${siteConfig.brandName} | ${siteConfig.brandTagline}`,
    description: siteConfig.description,
  },
  robots: {
    index: true,
    follow: true,
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#1f442e',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const hasVerifiedBrand = !/\[.*\]/.test(siteConfig.brandName);
  const hasVerifiedSiteUrl =
    siteConfig.siteUrl.startsWith('https://') ||
    (process.env.NODE_ENV !== 'production' && siteConfig.siteUrl.startsWith('http://'));

  return (
    <html lang="en">
      <body className="flex min-h-dvh flex-col bg-background text-text-primary">
        {hasVerifiedBrand && hasVerifiedSiteUrl && (
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                '@context': 'https://schema.org',
                '@graph': [
                  {
                    '@type': 'Organization',
                    name: siteConfig.brandName,
                    url: siteConfig.siteUrl,
                  },
                  {
                    '@type': 'WebSite',
                    name: siteConfig.brandName,
                    url: siteConfig.siteUrl,
                  },
                ],
              }),
            }}
          />
        )}
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-md focus:bg-brand-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-brand-primary-foreground"
        >
          Skip to main content
        </a>

        <LocaleProvider>
          <AnnouncementBar />
          <SiteHeader />

          <main id="main-content" className="flex-1">
            {children}
          </main>

          <SiteFooter />
          <AiAssistantWidget />
        </LocaleProvider>
      </body>
    </html>
  );
}
