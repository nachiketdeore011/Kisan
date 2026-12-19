import Link from 'next/link';
import { siteConfig } from '@/lib/site-config';

export default function OurStoryPage() {
  return (
    <main className="mx-auto max-w-4xl space-y-10 px-4 py-14 sm:px-6 lg:px-8">
      <header className="space-y-4 border-b border-border pb-8">
        <p className="text-xs font-semibold tracking-[0.2em] text-brand-secondary uppercase">
          Our Story &amp; Quality Approach
        </p>
        <h1 className="font-display text-4xl font-medium text-text-primary">
          Transparent sourcing and direct fulfilment.
        </h1>
        <p className="text-base leading-relaxed text-text-secondary">
          {siteConfig.brandName} operates a single-vendor natural foods storefront built around
          honest labelling, batch-level inventory inspection, and direct customer accountability.
        </p>
      </header>

      <section className="grid gap-6 sm:grid-cols-2">
        <div className="rounded-lg border border-border bg-surface p-6 space-y-2">
          <h2 className="font-display text-xl font-medium text-text-primary">Verified Claims Policy</h2>
          <p className="text-sm leading-relaxed text-text-secondary">
            Product claims and certifications are published only after supporting documentation is
            reviewed and remains unexpired. Mineral products such as pink salt are not labelled as
            organic.
          </p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-6 space-y-2">
          <h2 className="font-display text-xl font-medium text-text-primary">Batch-Tracked Stock</h2>
          <p className="text-sm leading-relaxed text-text-secondary">
            Incoming goods pass receiving and quality inspection before becoming available for
            sale. Orders allocate released, unexpired stock using First-Expiry-First-Out (FEFO).
          </p>
        </div>
      </section>

      <section className="rounded-lg border border-dashed border-border-strong bg-surface-cream p-6 text-sm text-text-secondary">
        Detailed farm provenance, legal business identity, and verified certification documents
        will be displayed here as they are approved by the company administrator.
      </section>

      <div>
        <Link
          href="/products"
          className="inline-flex rounded-full bg-brand-primary px-6 py-2.5 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
        >
          Browse Catalogue
        </Link>
      </div>
    </main>
  );
}
