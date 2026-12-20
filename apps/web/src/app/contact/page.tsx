'use client';

import { useState } from 'react';
import Link from 'next/link';
import { commerceRequest } from '@/lib/commerce-api';

export default function ContactSupportPage() {
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('ORDER_ISSUE');
  const [description, setDescription] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setError(null);
    try {
      const res = await commerceRequest<{ ticketNumber?: string }>('/api/v1/support/tickets', {
        method: 'POST',
        body: JSON.stringify({ subject, category, description }),
      });
      setMessage(`Support ticket created${res.ticketNumber ? `: ${res.ticketNumber}` : ''}.`);
      setSubject('');
      setDescription('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Please sign in on your Account page before raising a support ticket.',
      );
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-12 px-4 py-14 sm:px-6 lg:px-8">
      <header className="space-y-3 border-b border-border pb-6">
        <p className="text-xs font-semibold tracking-[0.2em] text-brand-secondary uppercase">
          Customer Support
        </p>
        <h1 className="font-display text-4xl font-medium text-text-primary">How can we help?</h1>
        <p className="text-sm text-text-secondary">
          Signed-in customers can raise and track support tickets directly. Official phone and email
          details will appear once verified in company settings.
        </p>
      </header>

      <section className="rounded-xl border border-border bg-surface p-6 space-y-4">
        <h2 className="font-display text-2xl font-medium text-text-primary">
          Create a Support Ticket
        </h2>
        {message && (
          <div className="rounded-md bg-success-surface px-4 py-3 text-sm text-success">
            {message}
          </div>
        )}
        {error && (
          <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">{error}</div>
        )}
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="support-category"
                className="mb-1 block text-xs font-medium text-text-secondary"
              >
                Category
              </label>
              <select
                id="support-category"
                name="category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-md border border-border-strong bg-background px-3 py-2 text-sm"
              >
                <option value="ORDER_ISSUE">Order Issue</option>
                <option value="DELIVERY_ISSUE">Delivery Issue</option>
                <option value="PAYMENT_ISSUE">Payment Issue</option>
                <option value="REFUND_REQUEST">Refund Request</option>
                <option value="PRODUCT_QUALITY">Product Quality</option>
                <option value="INVOICE_OR_GST">Invoice or GST</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="support-subject"
                className="mb-1 block text-xs font-medium text-text-secondary"
              >
                Subject
              </label>
              <input
                id="support-subject"
                name="subject"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Brief summary of your issue"
                className="w-full rounded-md border border-border-strong bg-background px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div>
            <label
              htmlFor="support-description"
              className="mb-1 block text-xs font-medium text-text-secondary"
            >
              Description
            </label>
            <textarea
              id="support-description"
              name="description"
              required
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide details so our support team can assist quickly..."
              className="w-full rounded-md border border-border-strong bg-background px-3 py-2 text-sm"
            />
          </div>
          <div className="flex items-center gap-3">
            <button
              type="submit"
              className="rounded-full bg-brand-primary px-6 py-2.5 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
            >
              Submit Ticket
            </button>
            <Link href="/account" className="text-xs text-text-secondary underline">
              Sign in first if needed
            </Link>
          </div>
        </form>
      </section>

      <section id="shipping" className="space-y-2 border-t border-border pt-8">
        <h2 className="font-display text-2xl font-medium text-text-primary">
          Shipping &amp; Delivery Policy
        </h2>
        <p className="text-sm leading-relaxed text-text-secondary">
          Home delivery availability, slots, and fees are validated server-side against configured
          PIN-code serviceability rules. Warehouse pickup is available where configured.
        </p>
      </section>

      <section id="returns" className="space-y-2 border-t border-border pt-8">
        <h2 className="font-display text-2xl font-medium text-text-primary">
          Refund &amp; Cancellation Policy
        </h2>
        <p className="text-sm leading-relaxed text-text-secondary">
          Eligible daily orders may be cancelled within the configured cancellation window (default
          6 hours before dispatch). Approved refunds follow our dual-control refund workflow.
        </p>
      </section>
    </div>
  );
}
