'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell } from '@/components/business/b2b-shell';
import { businessApi } from '@/lib/business-api';

const BUSINESS_TYPES = [
  'RETAIL_STORE',
  'GROCERY_STORE',
  'DISTRIBUTOR',
  'RESTAURANT',
  'HOTEL',
  'FOOD_BUSINESS',
  'INSTITUTIONAL_BUYER',
  'OTHER',
] as const;

export default function BusinessRegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({
    businessName: '',
    displayName: '',
    businessType: 'DISTRIBUTOR',
    businessAddressLine1: '',
    city: 'Nashik',
    state: 'Maharashtra',
    pinCode: '422001',
    contactPersonName: '',
    contactPhone: '',
    businessEmail: '',
    gstin: '',
    saveAsDraft: false,
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [successMsg, setSuccessMsg] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccessMsg('');
    try {
      const created = await businessApi.createOrUpdateApplication({
        businessName: form.businessName,
        displayName: form.displayName || undefined,
        businessType: form.businessType,
        businessAddressLine1: form.businessAddressLine1,
        city: form.city,
        state: form.state,
        pinCode: form.pinCode,
        contactPersonName: form.contactPersonName,
        contactPhone: form.contactPhone,
        businessEmail: form.businessEmail,
        gstin: form.gstin || undefined,
        saveAsDraft: form.saveAsDraft,
      });
      setSuccessMsg(
        `Application saved (${created.verificationStatus}). Upload your verification documents next.`,
      );
      setTimeout(() => router.push('/business/documents'), 800);
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <B2bPortalShell
      scope="customer"
      title="Business Registration"
      subtitle="Submit your business profile to apply for wholesale purchasing access."
    >
      <div className="mx-auto max-w-3xl rounded-xl border border-border bg-surface p-6 shadow-sm">
        <form onSubmit={handleSubmit} className="space-y-5">
          <ApiErrorBanner error={error} />
          {successMsg && (
            <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
              {successMsg}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="businessName" className="block text-sm font-medium text-text-primary">
                Legal Business Name *
              </label>
              <input
                id="businessName"
                required
                value={form.businessName}
                onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="displayName" className="block text-sm font-medium text-text-primary">
                Trade / Display Name
              </label>
              <input
                id="displayName"
                value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label htmlFor="businessType" className="block text-sm font-medium text-text-primary">
                Business Category *
              </label>
              <select
                id="businessType"
                value={form.businessType}
                onChange={(e) => setForm({ ...form, businessType: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              >
                {BUSINESS_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="gstin" className="block text-sm font-medium text-text-primary">
                GSTIN (Optional for non-GST entities)
              </label>
              <input
                id="gstin"
                maxLength={15}
                placeholder="15-character GSTIN"
                value={form.gstin}
                onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 font-mono text-sm uppercase"
              />
            </div>
          </div>

          <div>
            <label htmlFor="addr1" className="block text-sm font-medium text-text-primary">
              Registered Business Address *
            </label>
            <input
              id="addr1"
              required
              value={form.businessAddressLine1}
              onChange={(e) => setForm({ ...form, businessAddressLine1: e.target.value })}
              className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="city" className="block text-sm font-medium text-text-primary">
                City *
              </label>
              <input
                id="city"
                required
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="state" className="block text-sm font-medium text-text-primary">
                State *
              </label>
              <input
                id="state"
                required
                value={form.state}
                onChange={(e) => setForm({ ...form, state: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="pinCode" className="block text-sm font-medium text-text-primary">
                PIN Code *
              </label>
              <input
                id="pinCode"
                required
                pattern="\d{6}"
                value={form.pinCode}
                onChange={(e) => setForm({ ...form, pinCode: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="contactName" className="block text-sm font-medium text-text-primary">
                Contact Person *
              </label>
              <input
                id="contactName"
                required
                value={form.contactPersonName}
                onChange={(e) => setForm({ ...form, contactPersonName: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="contactPhone" className="block text-sm font-medium text-text-primary">
                Phone Number *
              </label>
              <input
                id="contactPhone"
                required
                placeholder="+919822001100"
                value={form.contactPhone}
                onChange={(e) => setForm({ ...form, contactPhone: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="businessEmail"
                className="block text-sm font-medium text-text-primary"
              >
                Business Email *
              </label>
              <input
                id="businessEmail"
                type="email"
                required
                value={form.businessEmail}
                onChange={(e) => setForm({ ...form, businessEmail: e.target.value })}
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              checked={form.saveAsDraft}
              onChange={(e) => setForm({ ...form, saveAsDraft: e.target.checked })}
            />
            Save as draft first (submit after uploading required documents)
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-brand-primary px-5 py-2.5 text-sm font-medium text-brand-primary-foreground transition hover:bg-brand-primary-hover disabled:opacity-60"
          >
            {submitting ? 'Saving Application...' : 'Save & Continue'}
          </button>
        </form>
      </div>
    </B2bPortalShell>
  );
}
