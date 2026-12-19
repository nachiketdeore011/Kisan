'use client';

import { useParams } from 'next/navigation';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import {
  type BusinessDocumentRecord,
  type BusinessProfileRecord,
  businessApi,
} from '@/lib/business-api';

export default function AdminBusinessApplicationReviewPage() {
  const params = useParams<{ applicationId: string }>();
  const applicationId = params?.applicationId ?? '';
  const [app, setApp] = useState<
    (BusinessProfileRecord & { documents: BusinessDocumentRecord[] }) | null
  >(null);
  const [decision, setDecision] = useState<
    'APPROVED' | 'REJECTED' | 'ADDITIONAL_INFORMATION_REQUIRED' | 'UNDER_REVIEW'
  >('APPROVED');
  const [reason, setReason] = useState('');
  const [gstinVerified, setGstinVerified] = useState(false);
  const [adminNotes, setAdminNotes] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  const loadApp = useCallback(async () => {
    if (!applicationId) return;
    setError(null);
    try {
      const data = await businessApi.getAdminApplication(applicationId);
      setApp(data);
      setGstinVerified(data.gstinVerified);
    } catch (err) {
      setError(err);
    }
  }, [applicationId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadApp();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadApp]);

  const handleReviewApp = async (e: FormEvent) => {
    e.preventDefault();
    if (!applicationId) return;
    setError(null);
    setNotice('');
    try {
      const updated = await businessApi.reviewApplication(applicationId, {
        decision,
        reason: reason || undefined,
        gstinVerified: decision === 'APPROVED' ? gstinVerified : undefined,
        adminNotes: adminNotes || undefined,
      });
      setNotice(`Application decision applied: ${updated.verificationStatus}`);
      await loadApp();
    } catch (err) {
      setError(err);
    }
  };

  const handleReviewDoc = async (docId: string, docDecision: 'VERIFIED' | 'REJECTED') => {
    setError(null);
    setNotice('');
    try {
      await businessApi.reviewDocument(docId, {
        decision: docDecision,
        reason:
          docDecision === 'REJECTED'
            ? reason || 'Document unreadable or mismatch during verification'
            : 'Document checked against submitted business details',
      });
      setNotice(`Document marked ${docDecision}.`);
      await loadApp();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="admin"
      title={app ? `Review: ${app.businessName}` : 'Business Application Review'}
      subtitle="Audit private verification files, record GST verification status, and approve or reject applications."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}

        {app && (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-xl font-semibold text-text-primary">
                    {app.businessName}
                  </h2>
                  <div className="flex gap-2">
                    <StatusPill status={app.verificationStatus} />
                    <StatusPill status={app.accountStatus} />
                  </div>
                </div>
                <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-text-secondary">Address</dt>
                    <dd className="text-text-primary">
                      {app.businessAddressLine1}, {app.city}, {app.state} ({app.pinCode})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">Contact</dt>
                    <dd className="text-text-primary">
                      {app.contactPersonName} • {app.contactPhone} • {app.businessEmail}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">Submitted GSTIN</dt>
                    <dd className="font-mono text-text-primary">{app.gstin || 'None'}</dd>
                  </div>
                  <div>
                    <dt className="text-text-secondary">Authoritative GST Verification</dt>
                    <dd className="text-text-primary">
                      {app.gstinVerified ? 'Verified by staff' : 'Not yet verified'}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
                <h3 className="font-display text-lg font-semibold text-text-primary">
                  Verification Documents ({app.documents.length})
                </h3>
                <div className="mt-3 divide-y divide-border text-sm">
                  {app.documents.map((doc) => (
                    <div
                      key={doc.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <div>
                        <div className="font-medium text-text-primary">
                          {doc.documentType.replaceAll('_', ' ')}
                        </div>
                        <div className="text-xs text-text-secondary">
                          {doc.originalFilename} • SHA-256:{' '}
                          <span className="font-mono">{doc.sha256Checksum?.slice(0, 12)}...</span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill status={doc.reviewStatus} />
                        <button
                          type="button"
                          onClick={() =>
                            void businessApi
                              .downloadAdminDocument(doc.id, doc.originalFilename)
                              .catch(setError)
                          }
                          className="rounded border border-border-strong px-2.5 py-1 text-xs hover:bg-surface-cream"
                        >
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReviewDoc(doc.id, 'VERIFIED')}
                          className="rounded bg-brand-primary px-2.5 py-1 text-xs text-brand-primary-foreground hover:bg-brand-primary-hover"
                        >
                          Verify
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReviewDoc(doc.id, 'REJECTED')}
                          className="rounded border border-error/40 px-2.5 py-1 text-xs text-error hover:bg-error-surface"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <form
              onSubmit={handleReviewApp}
              className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm"
            >
              <h3 className="font-display text-lg font-semibold text-text-primary">
                Application Decision
              </h3>

              <div>
                <label htmlFor="dec" className="block text-sm font-medium text-text-primary">
                  Decision
                </label>
                <select
                  id="dec"
                  value={decision}
                  onChange={(e) =>
                    setDecision(
                      e.target.value as
                        | 'APPROVED'
                        | 'REJECTED'
                        | 'ADDITIONAL_INFORMATION_REQUIRED'
                        | 'UNDER_REVIEW',
                    )
                  }
                  className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
                >
                  <option value="APPROVED">Approve Business</option>
                  <option value="ADDITIONAL_INFORMATION_REQUIRED">
                    Request Additional Information
                  </option>
                  <option value="REJECTED">Reject Application</option>
                  <option value="UNDER_REVIEW">Mark Under Review</option>
                </select>
              </div>

              <div>
                <label htmlFor="revReason" className="block text-sm font-medium text-text-primary">
                  Decision Reason
                </label>
                <textarea
                  id="revReason"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Required for rejection or info request"
                  className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="notes" className="block text-sm font-medium text-text-primary">
                  Internal Admin Notes
                </label>
                <textarea
                  id="notes"
                  rows={2}
                  value={adminNotes}
                  onChange={(e) => setAdminNotes(e.target.value)}
                  className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
                />
              </div>

              <label className="flex items-center gap-2 text-sm text-text-primary">
                <input
                  type="checkbox"
                  checked={gstinVerified}
                  onChange={(e) => setGstinVerified(e.target.checked)}
                />
                Mark GSTIN explicitly verified
              </label>

              <button
                type="submit"
                className="w-full rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
              >
                Submit Review Decision
              </button>
            </form>
          </div>
        )}
      </div>
    </B2bPortalShell>
  );
}
