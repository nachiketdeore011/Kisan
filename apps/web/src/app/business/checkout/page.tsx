'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell } from '@/components/business/b2b-shell';
import { businessApi, type BusinessCartState, formatPaise } from '@/lib/business-api';

export default function BusinessCheckoutPage() {
  const router = useRouter();
  const [cart, setCart] = useState<BusinessCartState | null>(null);
  const [fulfilmentType, setFulfilmentType] = useState<'HOME_DELIVERY' | 'COMPANY_PICKUP'>(
    'HOME_DELIVERY',
  );
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'NET_BANKING' | 'DEBIT_CARD'>('UPI');
  const [customerNote, setCustomerNote] = useState('');
  const [validatedTotalPaise, setValidatedTotalPaise] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const loadAndValidate = useCallback(async () => {
    setError(null);
    try {
      const activeCart = await businessApi.getCart();
      setCart(activeCart);
      if (activeCart.items.length > 0) {
        const validation = await businessApi.validateCheckout({
          fulfilmentType,
          paymentMethod,
        });
        setValidatedTotalPaise(validation.totalPayablePaise);
      }
    } catch (err) {
      setError(err);
    }
  }, [fulfilmentType, paymentMethod]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAndValidate();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAndValidate]);

  const handleCheckout = async (e: FormEvent) => {
    e.preventDefault();
    if (!cart || cart.items.length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      const idempotencyKey = `web-b2b-${Date.now()}`;
      const order = await businessApi.checkoutOrder({
        fulfilmentType,
        paymentMethod,
        customerNote: customerNote || undefined,
        expectedTotalPaise: validatedTotalPaise ?? cart.subtotalPaise,
        idempotencyKey,
      });
      router.push(`/business/orders/${order.orderId}`);
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <B2bPortalShell
      scope="customer"
      title="B2B Wholesale Checkout"
      subtitle="Online advance payment required prior to order confirmation, B2B GST invoice generation, and dispatch."
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <ApiErrorBanner error={error} />

        <form
          onSubmit={handleCheckout}
          className="space-y-5 rounded-xl border border-border bg-surface p-6 shadow-sm"
        >
          <div>
            <h2 className="font-display text-lg font-semibold text-text-primary">
              Fulfilment & Advance Payment
            </h2>
            <p className="mt-1 text-xs text-text-secondary">
              Orders use your approved business billing and GST snapshot. COD and credit terms are
              not enabled.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="fulfilment" className="block text-sm font-medium text-text-primary">
                Fulfilment Method
              </label>
              <select
                id="fulfilment"
                value={fulfilmentType}
                onChange={(e) =>
                  setFulfilmentType(e.target.value as 'HOME_DELIVERY' | 'COMPANY_PICKUP')
                }
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              >
                <option value="HOME_DELIVERY">Home / Business Delivery</option>
                <option value="COMPANY_PICKUP">Warehouse Pickup</option>
              </select>
            </div>

            <div>
              <label htmlFor="payMethod" className="block text-sm font-medium text-text-primary">
                Online Payment Method
              </label>
              <select
                id="payMethod"
                value={paymentMethod}
                onChange={(e) =>
                  setPaymentMethod(e.target.value as 'UPI' | 'NET_BANKING' | 'DEBIT_CARD')
                }
                className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              >
                <option value="UPI">UPI</option>
                <option value="NET_BANKING">Net Banking</option>
                <option value="DEBIT_CARD">Corporate / Debit Card</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="orderNote" className="block text-sm font-medium text-text-primary">
              Dispatch / Unloading Note (Optional)
            </label>
            <textarea
              id="orderNote"
              rows={2}
              value={customerNote}
              onChange={(e) => setCustomerNote(e.target.value)}
              className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
            />
          </div>

          {cart && (
            <div className="rounded-lg border border-border bg-surface-cream p-4 text-sm">
              <div className="flex justify-between">
                <span className="text-text-secondary">Items in Cart</span>
                <span className="font-medium text-text-primary">{cart.items.length} line(s)</span>
              </div>
              <div className="mt-1 flex justify-between text-base font-semibold text-text-primary">
                <span>Payable Total</span>
                <span>{formatPaise(validatedTotalPaise ?? cart.subtotalPaise)}</span>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={
              submitting || !cart || cart.items.length === 0 || !cart.meetsMinimumOrderValue
            }
            className="w-full rounded-md bg-brand-primary px-5 py-2.5 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover disabled:opacity-50"
          >
            {submitting ? 'Creating Wholesale Order...' : 'Place Order & Proceed to Payment'}
          </button>
        </form>
      </div>
    </B2bPortalShell>
  );
}
