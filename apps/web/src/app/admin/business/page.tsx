'use client';

import Link from 'next/link';
import { B2bPortalShell } from '@/components/business/b2b-shell';

const ADMIN_MODULES = [
  {
    href: '/admin/business/applications',
    title: 'Business Applications & Documents',
    description:
      'Review submitted business profiles, inspect private KYC/GST certificates in MinIO, request information, or approve.',
  },
  {
    href: '/admin/business/pricing',
    title: 'Wholesale Pricing & Tier Approvals',
    description:
      'Manage configurable wholesale pricing tiers, propose variant quantity breaks, and enforce MAIN_ADMIN approval.',
  },
  {
    href: '/admin/business/accounts',
    title: 'Approved Business Accounts & Controls',
    description:
      'Assign pricing tiers, configure minimum order values, category/PIN restrictions, suspend or reactivate accounts.',
  },
];

export default function AdminBusinessHomePage() {
  return (
    <B2bPortalShell
      scope="admin"
      title="B2B Operations Administration"
      subtitle="Centralized single-vendor business verification, wholesale pricing governance, and commercial controls."
    >
      <div className="grid gap-6 md:grid-cols-3">
        {ADMIN_MODULES.map((card) => (
          <Link
            key={card.href}
            href={card.href}
            className="rounded-xl border border-border bg-surface p-6 shadow-sm transition hover:border-brand-primary"
          >
            <h2 className="font-display text-lg font-semibold text-text-primary">{card.title}</h2>
            <p className="mt-2 text-sm text-text-secondary">{card.description}</p>
            <span className="mt-4 inline-block text-xs font-semibold text-brand-primary">
              Open Module →
            </span>
          </Link>
        ))}
      </div>
    </B2bPortalShell>
  );
}
