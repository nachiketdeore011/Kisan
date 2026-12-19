'use client';

import { useCallback, useEffect, useState } from 'react';
import { commerceRequest } from '@/lib/commerce-api';

interface ForecastOverview {
  advisoryOnly: boolean;
  latestRun: {
    id: string;
    modelMethod: string;
    horizonDays: number;
    observationCount: number;
    dataQuality: string;
    mae: string | null;
    rmse: string | null;
    wape: string | null;
    isApproved: boolean;
    executedAt: string;
    results: Array<{
      id: string;
      sku: string;
      forecastedQty: string;
      currentAvailable: number;
      stockoutRisk: boolean;
      suggestedReorderMin: number;
      suggestedReorderMax: number;
    }>;
  } | null;
}

export default function AdminForecastingPage() {
  const [data, setData] = useState<ForecastOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await commerceRequest<ForecastOverview>(
        '/api/v1/admin/forecasting/overview',
        {},
        { scope: 'admin' },
      );
      setData(res);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ai.forecasting.read permission required');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function runForecast() {
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(
        '/api/v1/admin/forecasting/run?horizonDays=14&lookbackDays=60',
        { method: 'POST' },
        { scope: 'admin' },
      );
      setMessage('Advisory demand forecast generated.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ai.forecasting.manage permission required');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-medium text-text-primary">
            Demand Forecasting (Advisory Only)
          </h1>
          <p className="mt-1 text-xs text-text-secondary">
            Estimates do not automatically modify inventory or create purchase orders.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runForecast()}
          className="rounded-full bg-brand-primary px-5 py-2 text-xs font-medium text-brand-primary-foreground"
        >
          Run 14-Day Forecast
        </button>
      </div>

      {message && <div className="rounded-md bg-success-surface px-4 py-3 text-sm text-success">{message}</div>}
      {error && <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">{error}</div>}

      {data?.latestRun ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-border bg-surface-cream p-4 text-xs text-text-secondary flex flex-wrap gap-6">
            <span><strong>Method:</strong> {data.latestRun.modelMethod}</span>
            <span><strong>Data Quality:</strong> {data.latestRun.dataQuality} ({data.latestRun.observationCount} obs)</span>
            <span><strong>MAE:</strong> {data.latestRun.mae ?? 'N/A'}</span>
            <span><strong>RMSE:</strong> {data.latestRun.rmse ?? 'N/A'}</span>
            <span><strong>WAPE:</strong> {data.latestRun.wape ? `${data.latestRun.wape}%` : 'N/A'}</span>
            <span><strong>Status:</strong> {data.latestRun.isApproved ? 'Approved' : 'Pending Approval'}</span>
            {!data.latestRun.isApproved && (
              <button
                type="button"
                onClick={() => {
                  const runId = data.latestRun?.id;
                  if (!runId) return;
                  void commerceRequest(
                    `/api/v1/admin/forecasting/runs/${runId}/approve`,
                    { method: 'POST' },
                    { scope: 'admin' },
                  )
                    .then(() => {
                      setMessage('Forecast run approved by MAIN_ADMIN.');
                      return load();
                    })
                    .catch((e) => setError(e instanceof Error ? e.message : 'Approval requires MAIN_ADMIN'));
                }}
                className="ml-auto rounded bg-brand-primary px-3 py-1 text-[11px] font-medium text-brand-primary-foreground"
              >
                Approve Model Run
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-border bg-surface">
            <table className="w-full text-sm">
              <thead className="bg-surface-cream text-left text-xs uppercase text-text-secondary">
                <tr>
                  <th className="px-4 py-3">SKU</th>
                  <th className="px-4 py-3">Est. Demand (14d)</th>
                  <th className="px-4 py-3">Current Stock</th>
                  <th className="px-4 py-3">Stockout Risk</th>
                  <th className="px-4 py-3">Suggested Range</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.latestRun.results.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-medium">{r.sku}</td>
                    <td className="px-4 py-3">{r.forecastedQty}</td>
                    <td className="px-4 py-3">{r.currentAvailable}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${r.stockoutRisk ? 'bg-warning-surface text-warning' : 'bg-success-surface text-success'}`}>
                        {r.stockoutRisk ? 'At Risk' : 'Covered'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {r.suggestedReorderMin}–{r.suggestedReorderMax}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        !error && (
          <p className="text-sm text-text-secondary">No forecast runs yet. Click Run 14-Day Forecast to evaluate historical demand.</p>
        )
      )}
    </div>
  );
}
