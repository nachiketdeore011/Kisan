'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell, StatusPill } from '@/components/business/b2b-shell';
import { businessApi, type BusinessOrderSummary, formatPaise } from '@/lib/business-api';

export default function BusinessOrdersPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<BusinessOrderSummary[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await businessApi.listOrders();
      setOrders(res.items);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOrders();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOrders]);

  const handleReorder = async (orderId: string) => {
    setError(null);
    try {
      await businessApi.reorderOrder(orderId);
      router.push('/business/cart');
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="customer"
      title="Business Order History"
      subtitle="Review wholesale orders, GST invoices, and reorder with live wholesale price recalculation."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />

        {loading ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Loading business orders...
          </div>
        ) : orders.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            No business orders placed yet.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-cream text-xs uppercase tracking-wider text-text-secondary">
                <tr>
                  <th className="px-4 py-3">Order Number</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Total</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {orders.map((order) => (
                  <tr key={order.orderId}>
                    <td className="px-4 py-3 font-mono font-medium text-text-primary">
                      <Link href={`/business/orders/${order.orderId}`} className="hover:underline">
                        {order.orderNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-text-secondary">
                      {new Date(order.createdAt).toLocaleDateString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                      })}
                    </td>
                    <td className="px-4 py-3">
                      <StatusPill status={order.orderStatus} />
                    </td>
                    <td className="px-4 py-3 font-semibold text-text-primary">
                      {formatPaise(order.totalPayablePaise, order.currency)}
                    </td>
                    <td className="space-x-2 px-4 py-3 text-right">
                      <Link
                        href={`/business/orders/${order.orderId}`}
                        className="rounded border border-border-strong px-2.5 py-1 text-xs font-medium hover:bg-surface-cream"
                      >
                        Details
                      </Link>
                      <button
                        type="button"
                        onClick={() => void handleReorder(order.orderId)}
                        className="rounded bg-brand-primary px-2.5 py-1 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                      >
                        Reorder
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </B2bPortalShell>
  );
}
