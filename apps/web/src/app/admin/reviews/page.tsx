'use client';

import { useCallback, useEffect, useState } from 'react';
import { commerceRequest } from '@/lib/commerce-api';

interface AdminReviewRow {
  id: string;
  rating: number;
  title: string;
  body: string;
  moderationStatus: string;
  reportCount: number;
  createdAt: string;
  product: { name: string };
  customer: { fullName: string };
}

export default function AdminReviewsPage() {
  const [reviews, setReviews] = useState<AdminReviewRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await commerceRequest<{ items: AdminReviewRow[] }>(
        '/api/v1/admin/reviews',
        {},
        { scope: 'admin' },
      );
      setReviews(data.items);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'reviews.moderate permission required.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function moderate(id: string, action: 'approve' | 'reject' | 'hide') {
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(
        `/api/v1/admin/reviews/${id}/${action}`,
        {
          method: 'POST',
          body: JSON.stringify({
            reason: action === 'reject' ? 'Rejected by moderator' : undefined,
          }),
        },
        { scope: 'admin' },
      );
      setMessage(`Review ${action} completed.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Moderation failed');
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="font-display text-3xl font-medium text-text-primary">Review Moderation</h1>
      {message && <div className="rounded-md bg-success-surface px-4 py-3 text-sm text-success">{message}</div>}
      {error && <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">{error}</div>}
      <div className="space-y-4">
        {reviews.map((r) => (
          <article key={r.id} className="rounded-xl border border-border bg-surface p-5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-text-primary">
                {r.product.name} · {'★'.repeat(r.rating)} — {r.title}
              </p>
              <span className="rounded-full bg-surface-cream px-2.5 py-0.5 text-xs font-medium">
                {r.moderationStatus}
              </span>
            </div>
            <p className="text-sm text-text-secondary">{r.body}</p>
            <p className="text-xs text-text-secondary">
              By {r.customer.fullName} · Reports: {r.reportCount}
            </p>
            <div className="flex gap-2 pt-1">
              <button onClick={() => void moderate(r.id, 'approve')} className="rounded-md bg-brand-primary px-3 py-1.5 text-xs text-brand-primary-foreground">
                Approve
              </button>
              <button onClick={() => void moderate(r.id, 'reject')} className="rounded-md border border-error text-error px-3 py-1.5 text-xs">
                Reject
              </button>
              <button onClick={() => void moderate(r.id, 'hide')} className="rounded-md border border-border-strong px-3 py-1.5 text-xs">
                Hide
              </button>
            </div>
          </article>
        ))}
        {reviews.length === 0 && !error && (
          <p className="text-sm text-text-secondary">No reviews awaiting moderation.</p>
        )}
      </div>
    </div>
  );
}
