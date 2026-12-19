'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { RecentlyViewedStrip } from '@/components/storefront/recently-viewed-strip';
import { commerceRequest, formatRupees } from '@/lib/commerce-api';

interface WishlistResponse {
  wishlistId: string;
  items: Array<{
    id: string;
    productId: string;
    product: {
      id: string;
      name: string;
      slug: string;
      shortDescription: string;
      variants: Array<{ id: string; sku: string; variantName: string; sellingPricePaise: number }>;
    };
  }>;
}

export default function WishlistPage() {
  const [wishlist, setWishlist] = useState<WishlistResponse | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await commerceRequest<WishlistResponse>('/api/v1/me/wishlist');
      setWishlist(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign in to view your saved wishlist.');
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function removeItem(itemId: string) {
    setMessage(null);
    setError(null);
    try {
      await commerceRequest(`/api/v1/me/wishlist/items/${itemId}`, { method: 'DELETE' });
      setMessage('Removed from wishlist.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to remove item');
    }
  }

  async function moveToCart(itemId: string, variantId?: string) {
    setMessage(null);
    setError(null);
    try {
      await commerceRequest(`/api/v1/me/wishlist/items/${itemId}/move-to-cart`, {
        method: 'POST',
        body: JSON.stringify({ productVariantId: variantId, quantity: 1 }),
      });
      setMessage('Moved item to your cart.');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not move item to cart');
    }
  }

  return (
    <main className="mx-auto max-w-5xl space-y-10 px-4 py-12 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-brand-secondary uppercase">
            Saved Items
          </p>
          <h1 className="mt-1 font-display text-4xl font-medium text-text-primary">Wishlist</h1>
        </div>
        <Link href="/products" className="text-sm font-medium text-brand-primary underline underline-offset-4">
          Continue Shopping
        </Link>
      </header>

      {message && <div className="rounded-md bg-success-surface px-4 py-3 text-sm text-success">{message}</div>}
      {error && (
        <div className="rounded-md bg-error-surface px-4 py-3 text-sm text-error">
          {error}{' '}
          <Link href="/account" className="underline font-medium">Go to Account</Link>
        </div>
      )}

      {wishlist && wishlist.items.length > 0 ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {wishlist.items.map((item) => {
            const firstVariant = item.product.variants[0];
            return (
              <article key={item.id} className="flex flex-col rounded-lg border border-border bg-surface p-5 space-y-3">
                <Link href={`/products/${item.product.slug}`} className="font-display text-xl font-medium text-text-primary hover:text-brand-primary">
                  {item.product.name}
                </Link>
                <p className="flex-1 text-sm text-text-secondary line-clamp-2">
                  {item.product.shortDescription}
                </p>
                {firstVariant && (
                  <p className="text-sm font-semibold text-brand-primary">
                    {formatRupees(firstVariant.sellingPricePaise)} · {firstVariant.variantName}
                  </p>
                )}
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    disabled={!firstVariant}
                    onClick={() => void moveToCart(item.id, firstVariant?.id)}
                    className="flex-1 rounded-full bg-brand-primary px-4 py-2 text-xs font-medium text-brand-primary-foreground hover:bg-brand-primary-hover disabled:opacity-50"
                  >
                    Move to Cart
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeItem(item.id)}
                    className="rounded-full border border-border-strong px-4 py-2 text-xs text-text-secondary hover:border-error hover:text-error"
                  >
                    Remove
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        !error && (
          <div className="rounded-lg border border-dashed border-border-strong bg-surface p-10 text-center text-sm text-text-secondary">
            Your wishlist is empty. Save products from the catalogue to revisit them anytime.
          </div>
        )
      )}

      <RecentlyViewedStrip />
    </main>
  );
}
