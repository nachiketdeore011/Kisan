'use client';

import Link from 'next/link';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell } from '@/components/business/b2b-shell';
import { businessApi, type BusinessCartState, formatPaise } from '@/lib/business-api';
import { promotionApi } from '@/lib/promotion-api';

type B2bCartWithPromotions = BusinessCartState & {
  discountAmountPaise?: number;
  totalPayablePaise?: number;
  appliedCouponCode?: string | null;
};

export default function BusinessCartPage() {
  const [cart, setCart] = useState<B2bCartWithPromotions | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  const loadCart = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCart(await businessApi.getCart());
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCart();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCart]);

  const handleUpdateQty = async (cartItemId: string, nextQty: number) => {
    setError(null);
    try {
      setCart(await businessApi.updateCartItem(cartItemId, Math.max(1, nextQty)));
    } catch (err) {
      setError(err);
    }
  };

  const handleRemove = async (cartItemId: string) => {
    setError(null);
    try {
      setCart(await businessApi.removeCartItem(cartItemId));
    } catch (err) {
      setError(err);
    }
  };

  const handleApplyB2bCoupon = async (e: FormEvent) => {
    e.preventDefault();
    if (!couponInput.trim() || !cart?.cartId) return;
    setError(null);
    try {
      await promotionApi.applyCoupon(couponInput.trim(), {
        cartId: cart.cartId,
        orderChannel: 'B2B',
      });
      setCouponInput('');
      await loadCart();
    } catch (err) {
      setError(err);
    }
  };

  const handleRemoveB2bCoupon = async () => {
    if (!cart?.cartId) return;
    setError(null);
    try {
      await promotionApi.removeCoupon({ cartId: cart.cartId, orderChannel: 'B2B' });
      await loadCart();
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="customer"
      title="B2B Wholesale Cart"
      subtitle="Quantities, MOQ limits, stock availability, and wholesale tier rates are recalculated server-side."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />

        {loading ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Loading wholesale cart...
          </div>
        ) : !cart || cart.items.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Your B2B wholesale cart is empty.{' '}
            <Link href="/business/catalogue" className="font-medium text-brand-primary underline">
              Browse Wholesale Catalogue
            </Link>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="divide-y divide-border rounded-xl border border-border bg-surface p-6 shadow-sm lg:col-span-2">
              {cart.items.map((item) => (
                <div
                  key={item.cartItemId}
                  className="flex flex-wrap items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
                >
                  <div>
                    <h2 className="font-medium text-text-primary">
                      {item.productName} — {item.variantName}
                    </h2>
                    <div className="font-mono text-xs text-text-secondary">
                      SKU: {item.sku} • Unit: {formatPaise(item.unitPricePaise, item.currency)} (
                      {item.pricingSource}) • MOQ: {item.minOrderQuantity}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <input
                      type="number"
                      min={item.minOrderQuantity}
                      max={item.maxOrderQuantity ?? undefined}
                      value={item.quantity}
                      onChange={(e) =>
                        void handleUpdateQty(item.cartItemId, Number(e.target.value) || 1)
                      }
                      aria-label={`Quantity for ${item.sku}`}
                      className="w-20 rounded-md border border-border-strong bg-surface px-2.5 py-1 text-sm"
                    />
                    <div className="w-28 text-right font-semibold text-text-primary">
                      {formatPaise(item.lineTotalPaise, item.currency)}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemove(item.cartItemId)}
                      className="rounded border border-error/40 px-2.5 py-1 text-xs text-error hover:bg-error-surface"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm">
              <h3 className="font-display text-lg font-semibold text-text-primary">
                Order Summary
              </h3>
              {cart.appliedCouponCode ? (
                <div className="flex items-center justify-between rounded-lg border border-success/30 bg-success-surface px-3 py-2 text-xs">
                  <span>
                    B2B Coupon: <strong className="font-mono">{cart.appliedCouponCode}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveB2bCoupon()}
                    className="font-medium text-error underline"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <form onSubmit={handleApplyB2bCoupon} className="flex gap-2">
                  <label htmlFor="b2b-coupon-code" className="sr-only">
                    B2B coupon code
                  </label>
                  <input
                    id="b2b-coupon-code"
                    name="couponCode"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="B2B Coupon code"
                    className="flex-1 rounded-md border border-border-strong bg-surface px-2.5 py-1.5 font-mono text-xs uppercase"
                  />
                  <button
                    type="submit"
                    className="rounded-md border border-brand-primary px-3 py-1.5 text-xs font-medium text-brand-primary hover:bg-surface-cream"
                  >
                    Apply
                  </button>
                </form>
              )}
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-text-secondary">Wholesale Subtotal</dt>
                  <dd className="font-semibold text-text-primary">
                    {formatPaise(cart.subtotalPaise)}
                  </dd>
                </div>
                {(cart.discountAmountPaise ?? 0) > 0 && (
                  <div className="flex justify-between text-success">
                    <dt>Promotional Discount</dt>
                    <dd>-{formatPaise(cart.discountAmountPaise ?? 0)}</dd>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-2 font-semibold text-text-primary">
                  <dt>Payable Total</dt>
                  <dd>{formatPaise(cart.totalPayablePaise ?? cart.subtotalPaise)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-text-secondary">Minimum Order Value</dt>
                  <dd className="text-text-primary">{formatPaise(cart.minOrderValuePaise)}</dd>
                </div>
              </dl>

              {!cart.meetsMinimumOrderValue && (
                <div className="rounded-lg border border-warning/30 bg-warning-surface p-3 text-xs text-warning">
                  Minimum B2B order value is {formatPaise(cart.minOrderValuePaise)}. Add additional
                  units before checkout.
                </div>
              )}

              <Link
                href="/business/checkout"
                className={`block w-full rounded-md px-4 py-2.5 text-center text-sm font-medium ${
                  cart.meetsMinimumOrderValue
                    ? 'bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover'
                    : 'pointer-events-none bg-surface-muted text-text-secondary'
                }`}
              >
                Proceed to B2B Checkout
              </Link>
            </div>
          </div>
        )}
      </div>
    </B2bPortalShell>
  );
}
