'use client';

import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  PromotionErrorBanner,
  PromotionPortalShell,
} from '@/components/promotions/promotion-shell';
import { formatPaise } from '@/lib/business-api';
import { type CartPromotionState, PromotionApiError, promotionApi } from '@/lib/promotion-api';

export default function B2cShoppingCartPage() {
  const [cart, setCart] = useState<CartPromotionState | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [variantInput, setVariantInput] = useState('');
  const [qtyInput, setQtyInput] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [priceChangeConfirm, setPriceChangeConfirm] = useState(false);

  const loadCart = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCart(await promotionApi.getB2cCart());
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

  const handleApplyCoupon = async (e: FormEvent) => {
    e.preventDefault();
    if (!couponInput.trim() || !cart) return;
    setError(null);
    setNotice('');
    try {
      const updated = await promotionApi.applyCoupon(couponInput.trim(), {
        cartId: cart.cartId,
        orderChannel: 'B2C',
      });
      setCart(updated);
      setCouponInput('');
      setNotice(`Coupon ${updated.appliedCouponCode ?? ''} applied cleanly.`);
    } catch (err) {
      setError(err);
    }
  };

  const handleRemoveCoupon = async () => {
    if (!cart) return;
    setError(null);
    setNotice('');
    try {
      const updated = await promotionApi.removeCoupon({
        cartId: cart.cartId,
        orderChannel: 'B2C',
      });
      setCart(updated);
      setNotice('Coupon removed and totals recalculated.');
    } catch (err) {
      setError(err);
    }
  };

  const handleAddItem = async (e: FormEvent) => {
    e.preventDefault();
    if (!variantInput.trim()) return;
    setError(null);
    try {
      const updated = await promotionApi.addB2cCartItem(variantInput.trim(), qtyInput);
      setCart(updated);
      setVariantInput('');
    } catch (err) {
      setError(err);
    }
  };

  const handleRemoveItem = async (lineKey: string) => {
    setError(null);
    try {
      setCart(await promotionApi.removeB2cCartItem(lineKey));
    } catch (err) {
      setError(err);
    }
  };

  const handleCheckout = async () => {
    if (!cart || cart.lines.length === 0) return;
    setError(null);
    setNotice('');
    try {
      const order = await promotionApi.checkoutB2cCart({
        expectedPayableTotalPaise: priceChangeConfirm ? undefined : cart.estimatedPayablePaise,
      });
      setPriceChangeConfirm(false);
      setNotice(
        `Order ${order.orderNumber} created cleanly (${formatPaise(order.totalPayablePaise)} payable; saved ${formatPaise(order.promotionSavingsPaise)}).`,
      );
      await loadCart();
    } catch (err) {
      if (err instanceof PromotionApiError && err.code === 'PROMOTION_PRICE_CHANGED') {
        setPriceChangeConfirm(true);
        await loadCart();
      }
      setError(err);
    }
  };

  return (
    <PromotionPortalShell
      scope="customer"
      title="Shopping Cart & Applied Offers"
      subtitle="Apply eligible coupon codes and review automatic promotional discounts calculated on the backend."
    >
      <div className="space-y-6">
        <PromotionErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}
        {priceChangeConfirm && (
          <div className="rounded-lg border border-warning/30 bg-warning-surface px-4 py-3 text-sm text-warning">
            Promotion or price totals changed. Updated backend prices are shown below—click Confirm
            & Checkout to proceed.
          </div>
        )}

        <form
          onSubmit={handleAddItem}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-4 shadow-sm"
        >
          <label htmlFor="cart-variant-id" className="sr-only">
            Product variant ID
          </label>
          <input
            id="cart-variant-id"
            value={variantInput}
            onChange={(e) => setVariantInput(e.target.value)}
            placeholder="ProductVariant UUID"
            className="flex-1 rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm"
          />
          <label htmlFor="cart-add-quantity" className="sr-only">
            Quantity to add
          </label>
          <input
            id="cart-add-quantity"
            type="number"
            min={1}
            value={qtyInput}
            onChange={(e) => setQtyInput(Math.max(1, Number(e.target.value) || 1))}
            className="w-24 rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm"
          />
          <button
            type="submit"
            className="rounded-md border border-brand-primary px-3.5 py-1.5 text-sm font-medium text-brand-primary hover:bg-surface-cream"
          >
            Add Item
          </button>
        </form>

        {loading ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Loading shopping cart...
          </div>
        ) : !cart || cart.lines.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Your shopping cart is empty.
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm lg:col-span-2">
              <div className="divide-y divide-border">
                {cart.lines.map((line) => (
                  <div
                    key={line.lineKey}
                    className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div>
                      <div className="font-medium text-text-primary">
                        {line.productName} ({line.variantName})
                        {line.isPromotionalFreeItem && (
                          <span className="ml-2 rounded bg-success-surface px-2 py-0.5 text-xs font-medium text-success">
                            BOGO / Free Item
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-text-secondary">
                        SKU: {line.sku} • Qty: {line.quantity} • Original:{' '}
                        {formatPaise(line.originalUnitPricePaise)} • Effective:{' '}
                        {formatPaise(line.discountedUnitPricePaise)}
                      </div>
                      {line.promotionDescriptionSnapshot && (
                        <div className="mt-0.5 text-xs text-brand-primary">
                          {line.promotionDescriptionSnapshot}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        {line.totalDiscountPaise > 0 && (
                          <div className="text-xs text-text-secondary line-through">
                            {formatPaise(line.lineSubtotalPaise)}
                          </div>
                        )}
                        <div className="font-semibold text-text-primary">
                          {formatPaise(line.finalLineTotalPaise)}
                        </div>
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${line.productName} from cart`}
                        onClick={() => void handleRemoveItem(line.lineKey)}
                        className="rounded border border-error/40 px-2.5 py-1 text-xs text-error hover:bg-error-surface"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {cart.appliedPromotions.length > 0 && (
                <div className="rounded-lg border border-success/25 bg-success-surface p-4 text-xs">
                  <div className="font-semibold text-success">Applied Promotional Savings</div>
                  <ul className="mt-1 space-y-1">
                    {cart.appliedPromotions.map((ap, i) => (
                      <li key={`${ap.campaignId}-${i}`} className="flex justify-between">
                        <span>
                          {ap.name} {ap.couponCode ? `(${ap.couponCode})` : '(Automatic)'}
                        </span>
                        <strong>-{formatPaise(ap.discountAmountPaise)}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm">
              <h2 className="font-display text-lg font-semibold text-text-primary">
                Coupons & Totals
              </h2>

              {cart.appliedCouponCode ? (
                <div className="flex items-center justify-between rounded-lg border border-success/30 bg-success-surface px-3 py-2 text-xs">
                  <span>
                    Coupon applied: <strong className="font-mono">{cart.appliedCouponCode}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveCoupon()}
                    className="font-medium text-error underline"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <form onSubmit={handleApplyCoupon} className="flex gap-2">
                  <label htmlFor="cart-coupon-code" className="sr-only">
                    Coupon code
                  </label>
                  <input
                    id="cart-coupon-code"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder="Enter coupon code"
                    className="flex-1 rounded-md border border-border-strong bg-surface px-3 py-1.5 font-mono text-sm uppercase"
                  />
                  <button
                    type="submit"
                    className="rounded-md bg-brand-primary px-3.5 py-1.5 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                  >
                    Apply
                  </button>
                </form>
              )}

              <dl className="space-y-2 border-t border-border pt-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-text-secondary">Original Subtotal</dt>
                  <dd>{formatPaise(cart.originalSubtotalPaise)}</dd>
                </div>
                <div className="flex justify-between text-success">
                  <dt>Total Savings</dt>
                  <dd>-{formatPaise(cart.totalSavingsPaise)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-text-secondary">Delivery Charge</dt>
                  <dd>{formatPaise(cart.deliveryFeePaise)}</dd>
                </div>
                <div className="flex justify-between border-t border-border pt-2 text-base font-semibold">
                  <dt>Estimated Payable</dt>
                  <dd>{formatPaise(cart.estimatedPayablePaise)}</dd>
                </div>
              </dl>

              <button
                type="button"
                onClick={() => void handleCheckout()}
                className="w-full rounded-md bg-brand-primary px-4 py-2.5 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
              >
                {priceChangeConfirm ? 'Confirm Updated Total & Checkout' : 'Proceed to Checkout'}
              </button>
            </div>
          </div>
        )}
      </div>
    </PromotionPortalShell>
  );
}
