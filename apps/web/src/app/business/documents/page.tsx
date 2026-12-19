'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import { type BusinessDocumentRecord, businessApi } from '@/lib/business-api';

const DOC_TYPES = [
  'GST_REGISTRATION_CERTIFICATE',
  'BUSINESS_REGISTRATION_CERTIFICATE',
  'SHOP_AND_ESTABLISHMENT',
  'FSSAI_LICENSE',
  'PAN_CARD',
  'OTHER_SUPPORTING_DOCUMENT',
] as const;

export default function BusinessDocumentsPage() {
  const [docs, setDocs] = useState<BusinessDocumentRecord[]>([]);
  const [documentType, setDocumentType] = useState<string>(DOC_TYPES[0]);
  const [expiryDate, setExpiryDate] = useState('');
  const [replacesDocumentId, setReplacesDocumentId] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [uploading, setUploading] = useState(false);

  const loadDocs = useCallback(async () => {
    setError(null);
    try {
      const list = await businessApi.listDocuments();
      setDocs(list);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDocs();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadDocs]);

  const handleUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    setUploading(true);
    setError(null);
    setNotice('');
    try {
      const fd = new FormData();
      fd.append('documentType', documentType);
      if (replacesDocumentId) fd.append('replacesDocumentId', replacesDocumentId);
      if (expiryDate) fd.append('expiryDate', expiryDate);
      fd.append('file', selectedFile);

      await businessApi.uploadDocument(fd);
      setSelectedFile(null);
      setReplacesDocumentId('');
      setNotice('Document uploaded securely to private verification storage.');
      await loadDocs();
    } catch (err) {
      setError(err);
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitApplication = async () => {
    setError(null);
    setNotice('');
    try {
      const submitted = await businessApi.submitApplication();
      setNotice(`Application submitted (${submitted.verificationStatus}).`);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="customer"
      title="Verification Documents"
      subtitle="Upload GST, registration, or food-business certificates stored in private encrypted storage."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleUpload}
            className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm"
          >
            <h2 className="font-display text-lg font-semibold text-text-primary">
              Upload Document
            </h2>

            <div>
              <label htmlFor="docType" className="block text-sm font-medium text-text-primary">
                Document Type
              </label>
              <select
                id="docType"
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value)}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              >
                {DOC_TYPES.map((dt) => (
                  <option key={dt} value={dt}>
                    {dt.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="docFile" className="block text-sm font-medium text-text-primary">
                File (PDF, JPG, PNG, WebP)
              </label>
              <input
                id="docFile"
                type="file"
                required
                accept=".pdf,.jpg,.jpeg,.png,.webp"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="mt-1 w-full text-sm text-text-secondary"
              />
            </div>

            <div>
              <label htmlFor="expiryDate" className="block text-sm font-medium text-text-primary">
                Expiry Date (Optional)
              </label>
              <input
                id="expiryDate"
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>

            {docs.length > 0 && (
              <div>
                <label htmlFor="replaceDoc" className="block text-sm font-medium text-text-primary">
                  Replaces Existing Document (Optional)
                </label>
                <select
                  id="replaceDoc"
                  value={replacesDocumentId}
                  onChange={(e) => setReplacesDocumentId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
                >
                  <option value="">None (New Upload)</option>
                  {docs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.documentType} — {d.originalFilename}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="w-full rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover disabled:opacity-60"
            >
              {uploading ? 'Uploading...' : 'Upload Privately'}
            </button>

            <button
              type="button"
              onClick={handleSubmitApplication}
              className="w-full rounded-md border border-brand-primary px-4 py-2 text-sm font-medium text-brand-primary hover:bg-surface-cream"
            >
              Submit Application for Review
            </button>
          </form>

          <div className="rounded-xl border border-border bg-surface p-6 shadow-sm lg:col-span-2">
            <h2 className="font-display text-lg font-semibold text-text-primary">
              Submitted Documents
            </h2>
            <div className="mt-4 divide-y divide-border text-sm">
              {docs.length === 0 ? (
                <p className="py-4 text-text-secondary">No documents uploaded yet.</p>
              ) : (
                docs.map((doc) => (
                  <div
                    key={doc.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div>
                      <div className="font-medium text-text-primary">
                        {doc.documentType.replaceAll('_', ' ')}
                      </div>
                      <div className="text-xs text-text-secondary">
                        {doc.originalFilename} • {(doc.fileSizeBytes / 1024).toFixed(1)} KB
                      </div>
                      {doc.rejectionReason && (
                        <div className="mt-1 text-xs text-error">Reason: {doc.rejectionReason}</div>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <StatusPill status={doc.reviewStatus} />
                      <button
                        type="button"
                        onClick={() =>
                          void businessApi
                            .downloadOwnDocument(doc.id, doc.originalFilename)
                            .catch(setError)
                        }
                        className="rounded border border-border-strong px-2.5 py-1 text-xs font-medium hover:bg-surface-cream"
                      >
                        Download
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </B2bPortalShell>
  );
}
