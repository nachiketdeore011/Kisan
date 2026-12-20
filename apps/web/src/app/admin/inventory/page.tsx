'use client';

import { useCallback, useEffect, useState } from 'react';
import { commerceRequest } from '@/lib/commerce-api';

interface BalanceRow {
  id: string;
  onHandQuantity: number;
  reservedQuantity: number;
  productVariant: { sku: string; variantName: string };
  warehouse: { name: string };
  inventoryBatch: { batchNumber: string; batchStatus: string; expiryDate: string | null };
}

interface AlertRow {
  id: string;
  alertType: string;
  severity: string;
  message: string;
  alertStatus: string;
}

export default function AdminInventoryPage() {
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [balRes, alertRes] = await Promise.all([
        commerceRequest<BalanceRow[]>('/api/v1/admin/inventory/balances'),
        commerceRequest<AlertRow[]>('/api/v1/admin/inventory/alerts'),
      ]);
      setBalances(balRes);
      setAlerts(alertRes);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Staff authorization required');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function evaluateAlerts() {
    setError(null);
    try {
      await commerceRequest('/api/v1/admin/inventory/alerts/evaluate', { method: 'POST' });
      setMessage('Inventory alerts refreshed.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Alert evaluation failed');
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-10 space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-stone-900">Admin Inventory &amp; Alerts</h1>
        <button
          onClick={() => void evaluateAlerts()}
          className="rounded-md bg-stone-900 px-4 py-2 text-sm text-white"
        >
          Evaluate Alerts
        </button>
      </div>

      {message && (
        <div className="rounded-md bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-medium text-stone-900">Active Alerts ({alerts.length})</h2>
        <div className="space-y-2">
          {alerts.map((a) => (
            <div
              key={a.id}
              className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm flex justify-between"
            >
              <span>
                <strong>
                  [{a.severity}] {a.alertType}
                </strong>{' '}
                — {a.message}
              </span>
              <span className="text-xs text-stone-600">{a.alertStatus}</span>
            </div>
          ))}
          {alerts.length === 0 && <p className="text-sm text-stone-600">No inventory alerts.</p>}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-medium text-stone-900">Batch Balances</h2>
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-left text-xs uppercase text-stone-500">
              <tr>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Warehouse</th>
                <th className="px-4 py-3">Batch</th>
                <th className="px-4 py-3">On Hand</th>
                <th className="px-4 py-3">Reserved</th>
                <th className="px-4 py-3">Available</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {balances.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-3 font-medium">{b.productVariant.sku}</td>
                  <td className="px-4 py-3">{b.warehouse.name}</td>
                  <td className="px-4 py-3 text-xs">
                    {b.inventoryBatch.batchNumber} ({b.inventoryBatch.batchStatus})
                  </td>
                  <td className="px-4 py-3">{b.onHandQuantity}</td>
                  <td className="px-4 py-3">{b.reservedQuantity}</td>
                  <td className="px-4 py-3 font-semibold">
                    {Math.max(0, b.onHandQuantity - b.reservedQuantity)}
                  </td>
                </tr>
              ))}
              {balances.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-stone-500">
                    No batch balances loaded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
