'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { commerceRequest, formatRupees } from '@/lib/commerce-api';

interface OrderSummary {
  id: string;
  orderNumber: string;
  orderStatus: string;
  orderType: string;
  totalPayablePaise: number;
  createdAt: string;
  items: Array<{ id: string; productNameSnapshot: string; quantity: number }>;
}

export default function OrdersPage() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    try {
      const data = await commerceRequest<{ items: OrderSummary[] }>('/api/v1/orders');
      setOrders(data.items);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign in to view your orders');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOrders();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOrders]);

  async function handleCancel(orderId: string) {
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(`/api/v1/orders/${orderId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by customer from order history' }),
      });
      setMessage('Order cancelled.');
      await loadOrders();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to cancel order');
    }
  }

  async function handleReorder(orderId: string) {
    setError(null);
    setMessage(null);
    try {
      await commerceRequest(`/api/v1/orders/${orderId}/reorder`, { method: 'POST' });
      setMessage('Eligible items added to your cart.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to reorder');
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-6 py-10 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-stone-900">Your Orders</h1>
        <div className="flex gap-3 text-sm">
          <Link href="/products" className="underline text-stone-700">Catalogue</Link>
          <Link href="/cart" className="underline text-stone-700">Cart</Link>
        </div>
      </div>

      {message && <div className="rounded-md bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-800">{message}</div>}
      {error && <div className="rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">{error}</div>}

      <div className="space-y-4">
        {orders.map((order) => (
          <div key={order.id} className="rounded-xl border border-stone-200 bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium text-stone-900">{order.orderNumber}</p>
                <p className="text-xs text-stone-500">
                  {order.orderType} · {new Date(order.createdAt).toLocaleString()}
                </p>
              </div>
              <div className="text-right">
                <span className="rounded-full bg-stone-100 px-3 py-1 text-xs font-medium text-stone-800">
                  {order.orderStatus}
                </span>
                <p className="mt-1 font-semibold text-sm">{formatRupees(order.totalPayablePaise)}</p>
              </div>
            </div>
            <p className="text-sm text-stone-600">
              {order.items.map((i) => `${i.productNameSnapshot} × ${i.quantity}`).join(', ')}
            </p>
            <div className="flex gap-2">
              <button onClick={() => void handleReorder(order.id)} className="rounded-md border border-stone-300 px-3 py-1.5 text-xs">
                Reorder
              </button>
              {['PENDING_PAYMENT', 'CONFIRMED', 'PROCESSING'].includes(order.orderStatus) && (
                <button onClick={() => void handleCancel(order.id)} className="rounded-md border border-red-300 text-red-700 px-3 py-1.5 text-xs">
                  Cancel Order
                </button>
              )}
            </div>
          </div>
        ))}
        {orders.length === 0 && !error && (
          <p className="text-sm text-stone-500">No orders placed yet.</p>
        )}
      </div>
    </main>
  );
}
