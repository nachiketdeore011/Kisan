'use client';

import { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { RecentlyViewedStrip } from '@/components/storefront/recently-viewed-strip';
import { commerceRequest, formatRupees, setGuestCartToken } from '@/lib/commerce-api';

interface ProductDetail {
  id: string;
  name: string;
  shortDescription: string;
  description: string;
  ingredients: string | null;
  origin: string | null;
  storageInstructions: string | null;
  usageInstructions: string | null;
  category: { name: string; slug: string };
  verifiedClaims: Array<{ id: string; claimType: string; description: string }>;
  variants: Array<{
    id: string;
    sku: string;
    variantName: string;
    packageQuantity: number;
    packageUnit: string;
    sellingPricePaise: number;
    compareAtPricePaise: number | null;
    minOrderQuantity: number;
    maxOrderQuantity: number | null;
    availableQuantity: number;
    inStock: boolean;
  }>;
}

interface ReviewSummaryPayload {
  summary: {
    averageRating: number;
    totalReviews: number;
    verifiedReviewCount: number;
    distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
  };
  items: Array<{
    id: string;
    rating: number;
    title: string;
    body: string;
    authorName: string;
    isVerifiedPurchase: boolean;
    createdAt: string;
  }>;
}

export default function ProductDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const router = useRouter();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [reviews, setReviews] = useState<ReviewSummaryPayload | null>(null);
  const [orderIdInput, setOrderIdInput] = useState('');
  const [ratingInput, setRatingInput] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewBody, setReviewBody] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadProduct = useCallback(async () => {
    try {
      const data = await commerceRequest<ProductDetail>(`/api/v1/catalogue/products/${slug}`);
      setProduct(data);
      if (data.variants[0]) {
        setSelectedVariantId(data.variants[0].id);
        setQuantity(data.variants[0].minOrderQuantity || 1);
      }
      setError(null);

      // Fire-and-forget recently viewed tracking for signed-in customers
      void commerceRequest(`/api/v1/me/recently-viewed/${data.id}`, { method: 'POST' }).catch(
        () => undefined,
      );

      // Load approved reviews + aggregate
      void commerceRequest<ReviewSummaryPayload>(`/api/v1/catalogue/products/${data.id}/reviews`)
        .then(setReviews)
        .catch(() => setReviews(null));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Product not found');
    }
  }, [slug]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadProduct();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadProduct]);

  const activeVariant =
    product?.variants.find((v) => v.id === selectedVariantId) ?? product?.variants[0] ?? null;

  async function addToCart(redirectToCheckout = false) {
    if (!activeVariant || !activeVariant.inStock) return;
    setMessage(null);
    setError(null);
    try {
      const res = await commerceRequest<{ guestCartToken?: string }>(
        '/api/v1/cart/items',
        {
          method: 'POST',
          body: JSON.stringify({ productVariantId: activeVariant.id, quantity }),
        },
        { includeGuestCart: true },
      );
      if (res.guestCartToken) {
        setGuestCartToken(res.guestCartToken);
      }
      if (redirectToCheckout) {
        router.push('/checkout');
        return;
      }
      setMessage('Added to cart.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to add item to cart');
    }
  }

  async function addToWishlist() {
    if (!product) return;
    setMessage(null);
    setError(null);
    try {
      await commerceRequest('/api/v1/me/wishlist/items', {
        method: 'POST',
        body: JSON.stringify({ productId: product.id }),
      });
      setMessage('Saved to your wishlist.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sign in to save items to your wishlist.');
    }
  }

  async function submitReview(e: React.FormEvent) {
    e.preventDefault();
    if (!product) return;
    setMessage(null);
    setError(null);
    try {
      await commerceRequest(`/api/v1/catalogue/products/${product.id}/reviews`, {
        method: 'POST',
        body: JSON.stringify({
          orderId: orderIdInput.trim(),
          productVariantId: activeVariant?.id,
          rating: ratingInput,
          title: reviewTitle.trim(),
          body: reviewBody.trim(),
        }),
      });
      setReviewTitle('');
      setReviewBody('');
      setOrderIdInput('');
      setMessage('Review submitted for moderation. It will appear publicly once approved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit verified review.');
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-12 px-4 py-10 sm:px-6 lg:px-8">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-text-secondary">
        <Link href="/" className="hover:text-brand-primary">
          Home
        </Link>
        <span>/</span>
        <Link href="/products" className="hover:text-brand-primary">
          Shop
        </Link>
        {product && (
          <>
            <span>/</span>
            <Link
              href={`/search?category=${encodeURIComponent(product.category.slug)}`}
              className="hover:text-brand-primary"
            >
              {product.category.name}
            </Link>
            <span>/</span>
            <span className="text-text-primary">{product.name}</span>
          </>
        )}
      </nav>

      {error && (
        <div className="rounded-md border border-error/20 bg-error-surface px-4 py-3 text-sm text-error">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-md border border-success/20 bg-success-surface px-4 py-3 text-sm text-success">
          {message}
        </div>
      )}

      {product && (
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <div className="flex aspect-square items-center justify-center rounded-xl border border-border bg-surface-cream p-10 text-center">
              <div className="space-y-2">
                <p className="text-xs font-semibold tracking-[0.2em] text-brand-secondary uppercase">
                  {product.category.name}
                </p>
                <p className="font-display text-3xl text-brand-primary">{product.name}</p>
                {activeVariant && (
                  <p className="text-sm text-text-secondary">
                    {activeVariant.packageQuantity}
                    {activeVariant.packageUnit} · SKU {activeVariant.sku}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-6 lg:col-span-6">
            <div>
              <p className="text-xs font-semibold tracking-[0.2em] text-brand-secondary uppercase">
                {product.category.name}
              </p>
              <h1 className="mt-1 font-display text-3xl font-medium text-text-primary sm:text-4xl">
                {product.name}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-text-secondary">
                {product.shortDescription}
              </p>
            </div>

            {activeVariant && (
              <div className="flex items-baseline gap-3 border-y border-border py-4">
                <span className="font-display text-3xl font-medium text-brand-primary">
                  {formatRupees(activeVariant.sellingPricePaise)}
                </span>
                {activeVariant.compareAtPricePaise &&
                  activeVariant.compareAtPricePaise > activeVariant.sellingPricePaise && (
                    <span className="text-sm text-text-secondary line-through">
                      {formatRupees(activeVariant.compareAtPricePaise)}
                    </span>
                  )}
                <span
                  className={`ml-auto rounded-full px-3 py-0.5 text-xs font-medium ${
                    activeVariant.inStock
                      ? 'bg-success-surface text-success'
                      : 'bg-error-surface text-error'
                  }`}
                >
                  {activeVariant.inStock
                    ? `${activeVariant.availableQuantity} in stock`
                    : 'Out of stock'}
                </span>
              </div>
            )}

            <div className="space-y-2.5">
              <p className="text-xs font-semibold tracking-wider text-text-secondary uppercase">
                Select Pack Size
              </p>
              <div className="flex flex-wrap gap-2">
                {product.variants.map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={activeVariant?.id === v.id}
                    onClick={() => {
                      setSelectedVariantId(v.id);
                      setQuantity(v.minOrderQuantity || 1);
                    }}
                    className={`rounded-md border px-3.5 py-2 text-sm transition-colors ${
                      activeVariant?.id === v.id
                        ? 'border-brand-primary bg-brand-primary text-brand-primary-foreground'
                        : 'border-border-strong bg-surface text-text-primary hover:border-brand-primary'
                    }`}
                  >
                    {v.variantName} ({v.packageQuantity}
                    {v.packageUnit})
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="number"
                aria-label="Quantity"
                min={activeVariant?.minOrderQuantity ?? 1}
                max={activeVariant?.availableQuantity || 1}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                className="w-24 rounded-md border border-border-strong bg-surface px-3 py-2.5 text-sm"
              />
              <button
                type="button"
                disabled={!activeVariant?.inStock}
                onClick={() => void addToCart(false)}
                className="rounded-full bg-brand-primary px-6 py-2.5 text-sm font-medium text-brand-primary-foreground transition-colors hover:bg-brand-primary-hover disabled:opacity-50"
              >
                Add to Cart
              </button>
              <button
                type="button"
                disabled={!activeVariant?.inStock}
                onClick={() => void addToCart(true)}
                className="rounded-full bg-brand-secondary px-6 py-2.5 text-sm font-medium text-brand-secondary-foreground transition-colors hover:bg-brand-secondary-hover disabled:opacity-50"
              >
                Buy Now
              </button>
              <button
                type="button"
                onClick={() => void addToWishlist()}
                className="rounded-full border border-border-strong px-4 py-2.5 text-sm text-text-primary hover:border-brand-primary"
              >
                Save to Wishlist
              </button>
            </div>

            <div className="space-y-4 border-t border-border pt-6 text-sm text-text-secondary">
              <div>
                <h2 className="font-display text-lg font-medium text-text-primary">Description</h2>
                <p className="mt-1 whitespace-pre-line leading-relaxed">{product.description}</p>
              </div>
              {product.ingredients && (
                <div>
                  <h3 className="font-semibold text-text-primary">Ingredients</h3>
                  <p className="mt-0.5">{product.ingredients}</p>
                </div>
              )}
              {product.origin && (
                <div>
                  <h3 className="font-semibold text-text-primary">Verified Origin</h3>
                  <p className="mt-0.5">{product.origin}</p>
                </div>
              )}
              {product.storageInstructions && (
                <div>
                  <h3 className="font-semibold text-text-primary">Storage</h3>
                  <p className="mt-0.5">{product.storageInstructions}</p>
                </div>
              )}
              {product.verifiedClaims.length > 0 && (
                <div>
                  <h3 className="font-semibold text-text-primary">Verified Claims</h3>
                  <ul className="mt-1.5 flex flex-wrap gap-2">
                    {product.verifiedClaims.map((claim) => (
                      <li
                        key={claim.id}
                        className="rounded-full bg-success-surface px-3 py-1 text-xs font-medium text-success"
                      >
                        {claim.claimType.replace(/_/g, ' ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Verified Customer Reviews */}
      {product && (
        <section className="grid gap-10 border-t border-border pt-12 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-7">
            <div>
              <h2 className="font-display text-2xl font-medium text-text-primary">
                Verified Customer Reviews
              </h2>
              {reviews && reviews.summary.totalReviews > 0 ? (
                <p className="mt-1 text-sm text-text-secondary">
                  <strong>{reviews.summary.averageRating.toFixed(1)} / 5</strong> based on{' '}
                  {reviews.summary.totalReviews} approved verified review
                  {reviews.summary.totalReviews === 1 ? '' : 's'}.
                </p>
              ) : (
                <p className="mt-1 text-sm text-text-secondary">
                  No approved reviews yet. Only customers with completed purchases may review.
                </p>
              )}
            </div>

            <div className="space-y-4">
              {reviews?.items.map((review) => (
                <article
                  key={review.id}
                  className="rounded-lg border border-border bg-surface p-5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-text-primary">
                      {'★'.repeat(review.rating)}
                      <span className="text-border-strong">
                        {'★'.repeat(5 - review.rating)}
                      </span>{' '}
                      <span className="ml-2 font-display text-base">{review.title}</span>
                    </div>
                    {review.isVerifiedPurchase && (
                      <span className="rounded-full bg-success-surface px-2.5 py-0.5 text-[11px] font-medium text-success">
                        Verified Purchase
                      </span>
                    )}
                  </div>
                  <p className="text-sm leading-relaxed text-text-secondary">{review.body}</p>
                  <p className="text-xs text-text-secondary">
                    {review.authorName} · {new Date(review.createdAt).toLocaleDateString()}
                  </p>
                </article>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5">
            <form
              onSubmit={(e) => void submitReview(e)}
              className="space-y-4 rounded-xl border border-border bg-surface-cream p-6"
            >
              <h3 className="font-display text-xl font-medium text-text-primary">
                Write a Verified Review
              </h3>
              <p className="text-xs text-text-secondary">
                Requires a completed or delivered order ID containing this product. Reviews enter
                moderation before appearing publicly.
              </p>
              <label htmlFor="review-order-id" className="sr-only">
                Completed order ID
              </label>
              <input
                id="review-order-id"
                required
                value={orderIdInput}
                onChange={(e) => setOrderIdInput(e.target.value)}
                placeholder="Completed Order ID (UUID)"
                className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
              <label htmlFor="review-rating" className="sr-only">
                Rating
              </label>
              <select
                id="review-rating"
                name="rating"
                value={ratingInput}
                onChange={(e) => setRatingInput(Number(e.target.value))}
                className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              >
                <option value={5}>5 — Excellent</option>
                <option value={4}>4 — Good</option>
                <option value={3}>3 — Average</option>
                <option value={2}>2 — Fair</option>
                <option value={1}>1 — Poor</option>
              </select>
              <label htmlFor="review-title" className="sr-only">
                Review headline
              </label>
              <input
                id="review-title"
                required
                value={reviewTitle}
                onChange={(e) => setReviewTitle(e.target.value)}
                placeholder="Review headline"
                className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
              <label htmlFor="review-body" className="sr-only">
                Review details
              </label>
              <textarea
                id="review-body"
                required
                rows={3}
                value={reviewBody}
                onChange={(e) => setReviewBody(e.target.value)}
                placeholder="Share your honest experience..."
                className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="w-full rounded-full bg-brand-primary px-5 py-2.5 text-sm font-medium text-brand-primary-foreground hover:bg-brand-primary-hover"
              >
                Submit Review for Moderation
              </button>
            </form>
          </div>
        </section>
      )}

      <RecentlyViewedStrip />
    </div>
  );
}
