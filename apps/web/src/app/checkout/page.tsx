'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { commerceRequest, formatRupees } from '@/lib/commerce-api';

interface AddressRow {
  id: string;
  addressName: string;
  city: string;
  pinCode: string;
  isDefault: boolean;
}

interface ValidationResult {
  valid: boolean;
  productSubtotalPaise: number;
  discountAmountPaise: number;
  deliveryFeePaise: number;
  totalPayablePaise: number;
  itemCount: number;
}

export default function CheckoutPage() {
  const [fulfilmentType, setFulfilmentType] = useState<'HOME_DELIVERY' | 'COMPANY_PICKUP'>(
    'HOME_DELIVERY',
  );
  const [addresses, setAddresses] = useState<AddressRow[]>([]);
  const [shippingAddressId, setShippingAddressId] = useState('');
  const [summary, setSummary] = useState<ValidationResult | null>(null);
  const [createdOrder, setCreatedOrder] = useState<{ id: string; orderNumber: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const loadAddresses = useCallback(async () => {
    try {
      const list = await commerceRequest<AddressRow[]>('/api/v1/me/addresses');
      setAddresses(list);
      const def = list.find((a) => a.isDefault) ?? list[0];
      if (def) setShippingAddressId(def.id);
    } catch {
      setAddresses([]);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAddresses();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAddresses]);

  async function handleValidate() {
    setError(null);
    try {
      const res = await commerceRequest<ValidationResult>(
        '/api/v1/checkout/validate',
        {
          method: 'POST',
          body: JSON.stringify({
            fulfilmentType,
            ...(fulfilmentType === 'HOME_DELIVERY' && shippingAddressId
              ? { shippingAddressId }
              : {}),
          }),
        },
        { includeGuestCart: true },
      );
      setSummary(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Checkout validation failed');
    }
  }

  async function handlePlaceOrder() {
    setError(null);
    try {
      const key = `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const res = await commerceRequest<{ order: { id: string; orderNumber: string } }>(
        '/api/v1/checkout',
        {
          method: 'POST',
          body: JSON.stringify({
            idempotencyKey: key,
            fulfilmentType,
            ...(fulfilmentType === 'HOME_DELIVERY' && shippingAddressId
              ? { shippingAddressId }
              : {}),
            initiatePayment: true,
          }),
        },
        { includeGuestCart: true },
      );
      setCreatedOrder(res.order);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Order creation failed');
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-6 py-10 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-stone-900">Checkout</h1>
        <Link href="/cart" className="text-sm underline text-stone-700">
          Back to Cart
        </Link>
      </div>

      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {createdOrder ? (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 space-y-3">
          <h2 className="text-lg font-medium text-emerald-900">Order Placed</h2>
          <p className="text-sm text-emerald-800">
            Order Number: <strong>{createdOrder.orderNumber}</strong>
          </p>
          <Link
            href="/orders"
            className="inline-block rounded-md bg-emerald-800 px-4 py-2 text-sm text-white"
          >
            View Orders
          </Link>
        </section>
      ) : (
        <section className="rounded-xl border border-stone-200 bg-white p-6 space-y-5">
          <div className="flex gap-3">
            <button
              type="button"
              aria-pressed={fulfilmentType === 'HOME_DELIVERY'}
              onClick={() => setFulfilmentType('HOME_DELIVERY')}
              className={`rounded-md border px-4 py-2 text-sm ${
                fulfilmentType === 'HOME_DELIVERY'
                  ? 'bg-stone-900 text-white border-stone-900'
                  : 'border-stone-300'
              }`}
            >
              Home Delivery
            </button>
            <button
              type="button"
              aria-pressed={fulfilmentType === 'COMPANY_PICKUP'}
              onClick={() => setFulfilmentType('COMPANY_PICKUP')}
              className={`rounded-md border px-4 py-2 text-sm ${
                fulfilmentType === 'COMPANY_PICKUP'
                  ? 'bg-stone-900 text-white border-stone-900'
                  : 'border-stone-300'
              }`}
            >
              Store / Warehouse Pickup
            </button>
          </div>

          {fulfilmentType === 'HOME_DELIVERY' && (
            <div className="space-y-2">
              <label
                htmlFor="delivery-address"
                className="block text-sm font-medium text-stone-700"
              >
                Delivery Address
              </label>
              <select
                id="delivery-address"
                name="deliveryAddress"
                value={shippingAddressId}
                onChange={(e) => setShippingAddressId(e.target.value)}
                className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm"
              >
                <option value="">Select saved address...</option>
                {addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.addressName} — {a.city} ({a.pinCode})
                  </option>
                ))}
              </select>
              <Link href="/account" className="text-xs underline text-stone-600">
                Manage addresses in Account
              </Link>
            </div>
          )}

          <div className="flex gap-3">
            <button
              onClick={() => void handleValidate()}
              className="rounded-md border border-stone-900 px-4 py-2 text-sm"
            >
              Validate Summary
            </button>
            <button
              onClick={() => void handlePlaceOrder()}
              className="rounded-md bg-emerald-700 px-4 py-2 text-sm text-white"
            >
              Place Order
            </button>
          </div>

          {summary && (
            <div className="rounded-lg bg-stone-50 border border-stone-200 p-4 text-sm space-y-1">
              <div className="flex justify-between">
                <span>Items ({summary.itemCount})</span>
                <span>{formatRupees(summary.productSubtotalPaise)}</span>
              </div>
              <div className="flex justify-between text-emerald-700">
                <span>Discounts</span>
                <span>-{formatRupees(summary.discountAmountPaise)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery Fee</span>
                <span>{formatRupees(summary.deliveryFeePaise)}</span>
              </div>
              <div className="flex justify-between font-semibold border-t border-stone-200 pt-2">
                <span>Total Payable</span>
                <span>{formatRupees(summary.totalPayablePaise)}</span>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
