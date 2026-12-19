'use client';

import { useState } from 'react';
import Link from 'next/link';
import { commerceRequest, formatRupees } from '@/lib/commerce-api';

export interface StorefrontProductCardData {
  id: string;
  name: string;
  slug: string;
  shortDescription: string;
  category: { name: string; slug: string };
  minPricePaise: number | null;
  inStock: boolean;
  verifiedClaims?: Array<{ claimType: string; description: string }>;
}

export function ProductCard({ product }: { product: StorefrontProductCardData }) {
  const [wishlistState, setWishlistState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  async function handleWishlist(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setWishlistState('saving');
    try {
      await commerceRequest('/api/v1/me/wishlist/items', {
        method: 'POST',
        body: JSON.stringify({ productId: product.id }),
      });
      setWishlistState('saved');
    } catch {
      setWishlistState('error');
    }
  }

  return (
    <article className="group flex flex-col overflow-hidden rounded-lg border border-border bg-surface transition-colors hover:border-border-strong">
      <Link href={`/products/${product.slug}`} className="relative block aspect-[4/3] bg-surface-cream">
        <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
          <span className="text-[10px] font-semibold tracking-[0.18em] text-text-secondary uppercase">
            {product.category.name}
          </span>
          <span className="mt-2 font-display text-lg text-brand-primary/80">
            {product.name}
          </span>
        </div>
        <button
          type="button"
          onClick={(e) => void handleWishlist(e)}
          aria-label={`Save ${product.name} to wishlist`}
          title={
            wishlistState === 'saved'
              ? 'Saved to wishlist'
              : wishlistState === 'error'
                ? 'Sign in to save to wishlist'
                : 'Add to wishlist'
          }
          className={`absolute top-3 right-3 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
            wishlistState === 'saved'
              ? 'border-brand-primary bg-brand-primary text-brand-primary-foreground'
              : 'border-border bg-surface/90 text-text-secondary hover:border-brand-primary hover:text-brand-primary'
          }`}
        >
          {wishlistState === 'saved' ? 'Saved' : wishlistState === 'error' ? 'Sign in' : 'Save'}
        </button>
      </Link>

      <div className="flex flex-1 flex-col p-5">
        <p className="text-[11px] font-medium tracking-wider text-brand-secondary uppercase">
          {product.category.name}
        </p>
        <Link href={`/products/${product.slug}`} className="mt-1">
          <h3 className="font-display text-lg font-medium text-text-primary transition-colors group-hover:text-brand-primary">
            {product.name}
          </h3>
        </Link>
        <p className="mt-1.5 line-clamp-2 flex-1 text-sm leading-relaxed text-text-secondary">
          {product.shortDescription}
        </p>

        <div className="mt-4 flex items-center justify-between border-t border-border pt-3.5 text-sm">
          <span className="font-semibold text-text-primary">
            {product.minPricePaise !== null ? `From ${formatRupees(product.minPricePaise)}` : 'Price on selection'}
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
              product.inStock
                ? 'bg-success-surface text-success'
                : 'bg-error-surface text-error'
            }`}
          >
            {product.inStock ? 'In stock' : 'Out of stock'}
          </span>
        </div>
      </div>
    </article>
  );
}
