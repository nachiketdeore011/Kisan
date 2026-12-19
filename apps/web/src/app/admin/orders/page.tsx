'use client';

import { useCallback, useEffect, useState } from 'react';
import { commerceRequest, formatRupees } from '@/lib/commerce-api';

interface AdminOrderRow {
  id: string;
  orderNumber: string;
  orderStatus: string;
  orderType: string;
  totalPayablePaise: number;
  createdAt: string;
}

export default function AdminOrdersPage() {
  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await commerceRequest<{ items: AdminOrderRow[] }>(
        '/api/v1/admin/orders',
        {},
        { scope: 'admin' },
      );
      setOrders(data.items);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'orders.read permission required.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function cancelOrder(orderId: string) {
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(
        `/api/v1/admin/orders/${orderId}/cancel`,
        {
          method: 'POST',
          body: JSON.stringify({ reason: 'Cancelled from unified admin console' }),
        },
        { scope: 'admin' },
      );
      setMessage('Order cancelled and active reservations released.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not cancel order');
    }
  }

  return (
    <div className="space-y-6">
      <h1 className="font-display text-3xl font-medium text-text-primary">Order Administration</h1>
      {message && <div className="rounded-md bg-success-surface px-4 py-3 text-sm text-success">{message}</div>}
      {error && <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">{error}</div>}
      <div className="overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full text-sm">
          <thead className="bg-surface-cream text-left text-xs uppercase text-text-secondary">
            <tr>
              <th className="px-4 py-3">Order #</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Total</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="px-4 py-3 font-medium text-text-primary">{o.orderNumber}</td>
                <td className="px-4 py-3 text-xs">{o.orderType}</td>
                <td className="px-4 py-3 text-xs font-medium">{o.orderStatus}</td>
                <td className="px-4 py-3">{formatRupees(o.totalPayablePaise)}</td>
                <td className="px-4 py-3 text-xs text-text-secondary">
                  {new Date(o.createdAt).toLocaleString()}
                </td>
                <td className="px-4 py-3">
                  {['PENDING_PAYMENT', 'CONFIRMED', 'PROCESSING', 'PACKED'].includes(o.orderStatus) && (
                    <button
                      onClick={() => void cancelOrder(o.id)}
                      className="text-xs text-error underline"
                    >
                      Cancel
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-6 text-center text-text-secondary">No orders loaded.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
