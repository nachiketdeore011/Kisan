'use client';

import { useCallback, useEffect, useState } from 'react';
import { commerceRequest } from '@/lib/commerce-api';

interface CoveragePayload {
  totalActiveProducts: number;
  translations: Array<{ locale: string; approvalStatus: string; count: number }>;
}

export default function AdminLocalizationPage() {
  const [coverage, setCoverage] = useState<CoveragePayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await commerceRequest<CoveragePayload>(
        '/api/v1/admin/localization/coverage',
        {},
        { scope: 'admin' },
      );
      setCoverage(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'localization.read permission required');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <div className="space-y-6">
      <h1 className="font-display text-3xl font-medium text-text-primary">
        Multilingual Coverage (EN / MR / HI)
      </h1>
      {error && <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">{error}</div>}
      {coverage && (
        <div className="space-y-4">
          <p className="text-sm text-text-secondary">
            Active products: <strong>{coverage.totalActiveProducts}</strong> · Fallback order: Requested locale &rarr; Default (EN) &rarr; Source record.
          </p>
          <div className="grid gap-4 sm:grid-cols-3">
            {coverage.translations.map((t) => (
              <div key={`${t.locale}-${t.approvalStatus}`} className="rounded-xl border border-border bg-surface p-5 text-sm">
                <p className="text-xs uppercase text-text-secondary">{t.locale} · {t.approvalStatus}</p>
                <p className="mt-2 font-display text-2xl text-brand-primary">{t.count}</p>
              </div>
            ))}
            {coverage.translations.length === 0 && (
              <p className="text-sm text-text-secondary">No translated product records submitted yet; storefront falls back safely to English source content.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
