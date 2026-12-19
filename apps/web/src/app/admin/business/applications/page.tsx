'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import { type BusinessProfileRecord, businessApi } from '@/lib/business-api';

const STATUS_FILTERS = [
  '',
  'UNDER_REVIEW',
  'SUBMITTED',
  'ADDITIONAL_INFORMATION_REQUIRED',
  'APPROVED',
  'REJECTED',
  'SUSPENDED',
] as const;

export default function AdminBusinessApplicationsPage() {
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [items, setItems] = useState<BusinessProfileRecord[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  const loadApps = useCallback(async (status: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await businessApi.listAdminApplications(status || undefined);
      setItems(res.items);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadApps(statusFilter);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadApps, statusFilter]);

  return (
    <B2bPortalShell
      scope="admin"
      title="Business Applications Queue"
      subtitle="Review onboarding applications, inspect uploaded verification documents, and manage status decisions."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm">
          <div className="flex items-center gap-2">
            <label htmlFor="statusFilter" className="text-xs font-medium text-text-secondary">
              Verification Status
            </label>
            <select
              id="statusFilter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm"
            >
              {STATUS_FILTERS.map((s) => (
                <option key={s || 'ALL'} value={s}>
                  {s ? s.replaceAll('_', ' ') : 'All Applications'}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => void loadApps(statusFilter)}
            className="rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium hover:bg-surface-cream"
          >
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Loading business applications...
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            No applications matched the selected filter.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-cream text-xs uppercase tracking-wider text-text-secondary">
                <tr>
                  <th className="px-4 py-3">Business Name</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">City / PIN</th>
                  <th className="px-4 py-3">GSTIN</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3 font-medium text-text-primary">{item.businessName}</td>
                    <td className="px-4 py-3 text-text-secondary">
                      {item.businessType.replaceAll('_', ' ')}
                    </td>
                    <td className="px-4 py-3 text-text-secondary">
                      {item.city}, {item.pinCode}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{item.gstin || '—'}</td>
                    <td className="px-4 py-3">
                      <StatusPill status={item.verificationStatus} />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/admin/business/applications/${item.id}`}
                        className="rounded bg-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                      >
                        Review
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </B2bPortalShell>
  );
}
