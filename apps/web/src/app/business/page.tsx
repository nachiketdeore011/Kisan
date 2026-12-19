'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import {
  type BusinessApplicationSummary,
  businessApi,
  BusinessApiError,
  formatPaise,
} from '@/lib/business-api';

export default function BusinessOverviewPage() {
  const [summary, setSummary] = useState<BusinessApplicationSummary | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notRegistered, setNotRegistered] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNotRegistered(false);
    try {
      const data = await businessApi.getOwnApplication();
      setSummary(data);
    } catch (err) {
      if (err instanceof BusinessApiError && err.code === 'BUSINESS_PROFILE_NOT_FOUND') {
        setNotRegistered(true);
      } else {
        setError(err);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSummary();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSummary]);

  return (
    <B2bPortalShell
      scope="customer"
      title="Wholesale Business Portal"
      subtitle="Manage business verification, GST details, wholesale tier pricing, and B2B orders."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />

        {loading && (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Loading business account status...
          </div>
        )}

        {!loading && notRegistered && (
          <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
            <h2 className="font-display text-xl font-semibold text-text-primary">
              Register Your Business for Wholesale Ordering
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-text-secondary">
              Direct single-vendor wholesale ordering from KISAN Harvest is available after business
              registration, verification document upload, and administrator approval.
            </p>
            <div className="mt-4">
              <Link
                href="/business/register"
                className="inline-flex rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
              >
                Start Business Application
              </Link>
            </div>
          </div>
        )}

        {!loading && summary && (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="rounded-xl border border-border bg-surface p-6 shadow-sm lg:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-semibold text-text-primary">
                    {summary.profile.businessName}
                  </h2>
                  <p className="mt-1 text-sm text-text-secondary">
                    {summary.profile.businessType.replaceAll('_', ' ')} • {summary.profile.city},{' '}
                    {summary.profile.state} ({summary.profile.pinCode})
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StatusPill status={summary.profile.verificationStatus} />
                  <StatusPill status={summary.profile.accountStatus} />
                </div>
              </div>

              {summary.profile.rejectionReason && (
                <div className="mt-4 rounded-lg border border-error/25 bg-error-surface p-3 text-sm text-error">
                  <strong>Rejection Notice:</strong> {summary.profile.rejectionReason}
                </div>
              )}

              {summary.profile.additionalInfoRequestReason && (
                <div className="mt-4 rounded-lg border border-warning/25 bg-warning-surface p-3 text-sm text-warning">
                  <strong>Additional Information Requested:</strong>{' '}
                  {summary.profile.additionalInfoRequestReason}
                </div>
              )}

              {summary.profile.suspensionReason && (
                <div className="mt-4 rounded-lg border border-error/25 bg-error-surface p-3 text-sm text-error">
                  <strong>Account Suspended:</strong> {summary.profile.suspensionReason}
                </div>
              )}

              <dl className="mt-6 grid gap-4 border-t border-border pt-4 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-text-secondary">GSTIN Status</dt>
                  <dd className="mt-1 font-medium text-text-primary">
                    {summary.profile.gstin || 'Not provided'}{' '}
                    <span className="text-xs text-text-secondary">
                      ({summary.profile.gstinVerified ? 'Verified by staff' : 'Format recorded'})
                    </span>
                  </dd>
                </div>
                <div>
                  <dt className="text-text-secondary">Minimum Order Value</dt>
                  <dd className="mt-1 font-medium text-text-primary">
                    {summary.profile.minOrderValuePaise != null
                      ? formatPaise(summary.profile.minOrderValuePaise)
                      : 'Store default'}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-secondary">Required Documents</dt>
                  <dd className="mt-1 font-medium text-text-primary">
                    {summary.requiredDocumentTypes.length > 0
                      ? summary.requiredDocumentTypes.join(', ')
                      : 'Standard verification'}
                  </dd>
                </div>
              </dl>

              <div className="mt-6 flex flex-wrap gap-3">
                {summary.profile.verificationStatus === 'APPROVED' &&
                  summary.profile.accountStatus === 'ACTIVE' && (
                    <Link
                      href="/business/catalogue"
                      className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                    >
                      Browse Wholesale Catalogue
                    </Link>
                  )}
                <Link
                  href="/business/documents"
                  className="rounded-md border border-border-strong bg-surface-cream px-4 py-2 text-sm font-medium text-text-primary hover:bg-surface-muted"
                >
                  Manage Documents ({summary.documents.length})
                </Link>
                <Link
                  href="/business/orders"
                  className="rounded-md border border-border-strong bg-surface-cream px-4 py-2 text-sm font-medium text-text-primary hover:bg-surface-muted"
                >
                  View Business Orders
                </Link>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
              <h3 className="font-display text-base font-semibold text-text-primary">
                Application History
              </h3>
              <ol className="mt-4 space-y-3 text-xs">
                {summary.statusHistory.map((item) => (
                  <li key={item.id} className="border-l-2 border-brand-primary/35 pl-3">
                    <div className="font-medium text-text-primary">
                      {item.newStatus.replaceAll('_', ' ')}
                    </div>
                    {item.reason && <p className="mt-0.5 text-text-secondary">{item.reason}</p>}
                    <time className="text-text-secondary">
                      {new Date(item.recordedAt).toLocaleString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                      })}
                    </time>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    </B2bPortalShell>
  );
}
