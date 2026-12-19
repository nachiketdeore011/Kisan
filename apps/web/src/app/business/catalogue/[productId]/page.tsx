'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell } from '@/components/business/b2b-shell';
import { businessApi, formatPaise, type WholesaleProductItem } from '@/lib/business-api';

export default function BusinessProductDetailPage() {
  const params = useParams<{ productId: string }>();
  const productId = params?.productId ?? '';
  const [product, setProduct] = useState<WholesaleProductItem | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [quote, setQuote] = useState<{
    unitPricePaise: number;
    lineTotalPaise: number;
    quoteExpiresAt: string;
  } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');

  const loadProduct = useCallback(async () => {
    if (!productId) return;
    setError(null);
    try {
      const data = await businessApi.getWholesaleProduct(productId);
      setProduct(data);
      const first = data.variants[0];
      if (first) {
        setSelectedVariantId(first.variantId);
        setQuantity(first.minOrderQuantity);
      }
    } catch (err) {
      setError(err);
    }
  }, [productId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadProduct();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadProduct]);

  const handleQuote = async () => {
    if (!selectedVariantId) return;
    setError(null);
    try {
      const res = await businessApi.quotePricing([{ variantId: selectedVariantId, quantity }]);
      const line = res.items[0];
      if (line) {
        setQuote({
          unitPricePaise: line.unitPricePaise,
          lineTotalPaise: line.lineTotalPaise,
          quoteExpiresAt: res.quoteExpiresAt,
        });
      }
    } catch (err) {
      setError(err);
    }
  };

  const handleAdd = async () => {
    if (!selectedVariantId) return;
    setError(null);
    setNotice('');
    try {
      await businessApi.addCartItem(selectedVariantId, quantity);
      setNotice('Variant added to your B2B wholesale cart.');
    } catch (err) {
      setError(err);
    }
  };

  const activeVariant = product?.variants.find((v) => v.variantId === selectedVariantId);

  return (
    <B2bPortalShell
      scope="customer"
      title={product?.name ?? 'Wholesale Product Detail'}
      subtitle="Inspect variant-specific bulk pricing slabs and request a server-verified quote."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}
          </div>
        )}

        {product && (
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm lg:col-span-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-brand-secondary">
                {product.category.name}
              </p>
              <h2 className="font-display text-2xl font-semibold text-text-primary">
                {product.name}
              </h2>
              {product.description && (
                <p className="text-sm text-text-secondary">{product.description}</p>
              )}

              <div>
                <h3 className="text-sm font-semibold text-text-primary">Select Pack Variant</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {product.variants.map((v) => (
                    <button
                      key={v.variantId}
                      type="button"
                      onClick={() => {
                        setSelectedVariantId(v.variantId);
                        setQuantity(v.minOrderQuantity);
                        setQuote(null);
                      }}
                      className={`rounded-md border px-3 py-2 text-sm font-medium ${
                        selectedVariantId === v.variantId
                          ? 'border-brand-primary bg-brand-primary text-brand-primary-foreground'
                          : 'border-border-strong bg-surface-cream text-text-primary'
                      }`}
                    >
                      {v.variantName} ({v.sku})
                    </button>
                  ))}
                </div>
              </div>

              {activeVariant && (
                <div className="rounded-lg border border-border bg-surface-cream p-4">
                  <h4 className="text-sm font-semibold text-text-primary">
                    Approved Quantity Pricing Table
                  </h4>
                  <table className="mt-2 w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-border text-xs text-text-secondary">
                        <th className="py-1.5">Quantity Slab</th>
                        <th className="py-1.5">Unit Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeVariant.quantityBreaks.map((qb) => (
                        <tr key={qb.ruleId} className="border-b border-border/50">
                          <td className="py-1.5">
                            {qb.minQuantity}
                            {qb.maxQuantity ? ` to ${qb.maxQuantity}` : '+'} units
                          </td>
                          <td className="py-1.5 font-semibold">
                            {formatPaise(qb.unitPricePaise, qb.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="space-y-4 rounded-xl border border-border bg-surface p-6 shadow-sm">
              <h3 className="font-display text-lg font-semibold text-text-primary">
                Order & Live Server Quote
              </h3>
              <div>
                <label htmlFor="qty" className="block text-sm font-medium text-text-primary">
                  Quantity
                </label>
                <input
                  id="qty"
                  type="number"
                  min={activeVariant?.minOrderQuantity ?? 1}
                  value={quantity}
                  onChange={(e) => {
                    setQuantity(Math.max(1, Number(e.target.value) || 1));
                    setQuote(null);
                  }}
                  className="mt-1 w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
                />
              </div>

              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => void handleQuote()}
                  className="rounded-md border border-brand-primary px-4 py-2 text-sm font-medium text-brand-primary hover:bg-surface-cream"
                >
                  Calculate Authoritative Quote
                </button>
                <button
                  type="button"
                  onClick={() => void handleAdd()}
                  className="rounded-md bg-brand-primary px-4 py-2 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
                >
                  Add to B2B Cart
                </button>
              </div>

              {quote && (
                <div className="rounded-lg border border-success/25 bg-success-surface p-4 text-sm">
                  <div>
                    Unit Price: <strong>{formatPaise(quote.unitPricePaise)}</strong>
                  </div>
                  <div className="mt-1">
                    Line Total: <strong>{formatPaise(quote.lineTotalPaise)}</strong>
                  </div>
                  <div className="mt-1 text-xs text-text-secondary">
                    Valid until{' '}
                    {new Date(quote.quoteExpiresAt).toLocaleTimeString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </B2bPortalShell>
  );
}
