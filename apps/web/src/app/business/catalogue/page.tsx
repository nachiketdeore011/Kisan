'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApiErrorBanner, B2bPortalShell } from '@/components/business/b2b-shell';
import { businessApi, formatPaise, type WholesaleProductItem } from '@/lib/business-api';

export default function BusinessCataloguePage() {
  const [categories, setCategories] = useState<
    Array<{ categoryId: string; name: string; slug: string }>
  >([]);
  const [selectedCategory, setSelectedCategory] = useState('');
  const [assignedTier, setAssignedTier] = useState<{
    tierId: string;
    tierCode: string;
    tierName: string;
  } | null>(null);
  const [items, setItems] = useState<WholesaleProductItem[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);

  const loadCatalogue = useCallback(async (categoryId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const [catRes, catListRes] = await Promise.all([
        businessApi.getWholesaleCatalogue(categoryId),
        businessApi.getCatalogueCategories(),
      ]);
      setAssignedTier(catRes.assignedTier);
      setItems(catRes.items);
      setCategories(catListRes.categories);
      const nextQty: Record<string, number> = {};
      for (const product of catRes.items) {
        for (const variant of product.variants) {
          nextQty[variant.variantId] = variant.minOrderQuantity;
        }
      }
      setQuantities((prev) => ({ ...nextQty, ...prev }));
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCatalogue(selectedCategory || undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCatalogue, selectedCategory]);

  const handleAddToCart = async (variantId: string) => {
    setError(null);
    setNotice('');
    try {
      const qty = quantities[variantId] ?? 1;
      await businessApi.addCartItem(variantId, qty);
      setNotice('Added item to your B2B wholesale cart with verified tier pricing.');
    } catch (err) {
      setError(err);
    }
  };

  return (
    <B2bPortalShell
      scope="customer"
      title="Wholesale Catalogue"
      subtitle="Approved variant-level wholesale slabs calculated directly from backend pricing rules."
    >
      <div className="space-y-6">
        <ApiErrorBanner error={error} />
        {notice && (
          <div className="rounded-lg border border-success/30 bg-success-surface px-4 py-3 text-sm text-success">
            {notice}{' '}
            <Link href="/business/cart" className="font-semibold underline">
              View Cart
            </Link>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface p-4 shadow-sm">
          <div className="text-sm">
            <span className="text-text-secondary">Assigned Wholesale Tier: </span>
            <span className="font-semibold text-brand-primary">
              {assignedTier
                ? `${assignedTier.tierName} (${assignedTier.tierCode})`
                : 'None assigned'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="catFilter" className="text-xs font-medium text-text-secondary">
              Category
            </label>
            <select
              id="catFilter"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="rounded-md border border-border-strong bg-surface px-3 py-1.5 text-sm"
            >
              <option value="">All Permitted Categories</option>
              {categories.map((c) => (
                <option key={c.categoryId} value={c.categoryId}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loading ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            Loading wholesale catalogue...
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-border bg-surface p-6 text-sm text-text-secondary">
            No wholesale products matched the selected filter.
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            {items.map((product) => (
              <div
                key={product.productId}
                className="flex flex-col justify-between rounded-xl border border-border bg-surface p-6 shadow-sm"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-medium uppercase tracking-wider text-brand-secondary">
                        {product.category.name}
                      </span>
                      <h2 className="mt-1 font-display text-xl font-semibold text-text-primary">
                        <Link
                          href={`/business/catalogue/${product.productId}`}
                          className="hover:underline"
                        >
                          {product.name}
                        </Link>
                      </h2>
                    </div>
                    <Link
                      href={`/business/catalogue/${product.productId}`}
                      className="rounded border border-border-strong px-2.5 py-1 text-xs font-medium text-text-primary hover:bg-surface-cream"
                    >
                      Quantity Slabs
                    </Link>
                  </div>

                  <div className="mt-4 space-y-4">
                    {product.variants.map((variant) => (
                      <div
                        key={variant.variantId}
                        className="rounded-lg border border-border bg-surface-cream p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-medium text-text-primary">
                              {variant.variantName} ({variant.packageQuantity} {variant.packageUnit}
                              )
                            </div>
                            <div className="font-mono text-xs text-text-secondary">
                              SKU: {variant.sku} • MOQ: {variant.minOrderQuantity} • Stock:{' '}
                              {variant.availableStock}
                            </div>
                          </div>
                        </div>

                        {variant.quantityBreaks.length > 0 ? (
                          <div className="mt-3 flex flex-wrap gap-2">
                            {variant.quantityBreaks.map((qb) => (
                              <span
                                key={qb.ruleId}
                                className="rounded border border-border bg-surface px-2 py-1 text-xs"
                              >
                                {qb.minQuantity}
                                {qb.maxQuantity ? `–${qb.maxQuantity}` : '+'}:{' '}
                                <strong>{formatPaise(qb.unitPricePaise, qb.currency)}</strong>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-text-secondary">
                            {variant.retailFallbackUnitPricePaise != null
                              ? `Approved fallback rate: ${formatPaise(variant.retailFallbackUnitPricePaise, variant.currency)}`
                              : 'No approved wholesale slab active for this variant'}
                          </p>
                        )}

                        <div className="mt-3 flex items-center gap-2">
                          <input
                            type="number"
                            min={variant.minOrderQuantity}
                            max={variant.maxOrderQuantity ?? undefined}
                            value={quantities[variant.variantId] ?? variant.minOrderQuantity}
                            onChange={(e) =>
                              setQuantities({
                                ...quantities,
                                [variant.variantId]: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            aria-label={`Quantity for ${variant.sku}`}
                            className="w-24 rounded-md border border-border-strong bg-surface px-2.5 py-1.5 text-sm"
                          />
                          <button
                            type="button"
                            disabled={!variant.inStock}
                            onClick={() => void handleAddToCart(variant.variantId)}
                            className="rounded-md bg-brand-primary px-3.5 py-1.5 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover disabled:opacity-50"
                          >
                            {variant.inStock ? 'Add to B2B Cart' : 'Out of Stock'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </B2bPortalShell>
  );
}
