'use client';

import { useCallback, useEffect, useState } from 'react';
import { commerceRequest, formatRupees } from '@/lib/commerce-api';

interface AnalyticsOverview {
  periodKey: string;
  timezone: string;
  calculatedAt: string;
  sales: {
    totalOrders: number;
    confirmedOrders: number;
    confirmedSalesPaise: number;
    discountsGrantedPaise: number;
    processedRefundsPaise: number;
    netSalesPaise: number;
    averageOrderValuePaise: number;
  };
  businessSegments: Array<{
    channel: string;
    confirmedOrders: number;
    confirmedSalesPaise: number;
  }>;
}

export default function AdminAnalyticsPage() {
  const [period, setPeriod] = useState('30d');
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (p: string) => {
    try {
      const data = await commerceRequest<AnalyticsOverview>(
        `/api/v1/admin/analytics/overview?period=${encodeURIComponent(p)}`,
        {},
        { scope: 'admin' },
      );
      setOverview(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'analytics.read permission required');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(period);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load, period]);

  async function handleExport() {
    try {
      const res = await commerceRequest<{ filename: string; content: string }>(
        `/api/v1/admin/analytics/export?period=${encodeURIComponent(period)}`,
        {},
        { scope: 'admin' },
      );
      const blob = new Blob([res.content], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export permission required');
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium text-text-primary">
            Business Analytics
          </h1>
          <p className="mt-1 text-xs text-text-secondary">
            Asia/Kolkata date boundaries · Confirmed orders only (pending/failed excluded from
            sales).
          </p>
        </div>
        <div className="flex gap-2">
          <label htmlFor="analytics-period" className="sr-only">
            Analytics period
          </label>
          <select
            id="analytics-period"
            name="period"
            value={period}
            onChange={(e) => {
              const next = e.target.value;
              setPeriod(next);
              void load(next);
            }}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
          >
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="90d">Last 90 Days</option>
            <option value="this_month">This Month</option>
            <option value="prev_month">Previous Month</option>
            <option value="fy">Financial Year (IST)</option>
          </select>
          <button
            type="button"
            onClick={() => void handleExport()}
            className="rounded-md border border-brand-primary px-4 py-2 text-xs font-medium text-brand-primary hover:bg-brand-primary hover:text-brand-primary-foreground"
          >
            Export CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">{error}</div>
      )}

      {overview && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs uppercase text-text-secondary">Confirmed Sales</p>
              <p className="mt-2 font-display text-2xl font-medium text-brand-primary">
                {formatRupees(overview.sales.confirmedSalesPaise)}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs uppercase text-text-secondary">Net Sales (after refunds)</p>
              <p className="mt-2 font-display text-2xl font-medium text-text-primary">
                {formatRupees(overview.sales.netSalesPaise)}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs uppercase text-text-secondary">Confirmed / Total Orders</p>
              <p className="mt-2 font-display text-2xl font-medium text-text-primary">
                {overview.sales.confirmedOrders} / {overview.sales.totalOrders}
              </p>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <p className="text-xs uppercase text-text-secondary">Average Order Value</p>
              <p className="mt-2 font-display text-2xl font-medium text-text-primary">
                {formatRupees(overview.sales.averageOrderValuePaise)}
              </p>
            </div>
          </div>

          <section className="rounded-xl border border-border bg-surface p-6 space-y-3">
            <h2 className="font-display text-xl font-medium">B2B vs B2C Breakdown</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {overview.businessSegments.map((seg) => (
                <div key={seg.channel} className="rounded-lg bg-surface-cream p-4 text-sm">
                  <p className="font-semibold text-brand-primary">{seg.channel}</p>
                  <p className="text-text-secondary">
                    {seg.confirmedOrders} confirmed order(s) ·{' '}
                    {formatRupees(seg.confirmedSalesPaise)}
                  </p>
                </div>
              ))}
              {overview.businessSegments.length === 0 && (
                <p className="text-sm text-text-secondary">No confirmed sales in this period.</p>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
