# Tasks 25–29: Premium Storefront, Account, Unified Admin, Search & Engagement

## Visual Direction — Modern Premium Natural Brand (Option 3)
Reuses existing design tokens in `apps/web/src/styles/tokens.css`:
- Forest Green primary (`#1f442e`), Warm Earth secondary (`#7a4e24`), Ivory background (`#faf6ee`), Cream surfaces (`#f3ece0`), WCAG AA/AAA text hierarchy (`#1b221c`, `#4a554c`).
- Georgia serif display typography (`--font-display`) paired with system sans (`--font-sans`).
- Editable logo/brand placeholder via `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_TAGLINE`, `NEXT_PUBLIC_BRAND_MARK` (`apps/web/src/lib/site-config.ts`).

## Routes Implemented (`apps/web/src/app/`)
- **Task 25 — Storefront:** `/` (editorial homepage wired to real categories, featured/new arrivals, active offers, B2B intro, recently viewed), `/products`, `/products/[slug]`, `/our-story`, `/contact`, plus global `AnnouncementBar`, `SiteHeader` (with debounced search autocomplete & mobile drawer), and `SiteFooter`.
- **Task 26 — Account & Checkout:** `/account`, `/cart`, `/checkout`, `/orders`.
- **Task 27 — Unified Admin Console:** `/admin` (layout with permission-scoped sidebar + staff sign-in + real aggregation endpoint `GET /api/v1/admin/overview/summary`), `/admin/catalogue`, `/admin/inventory`, `/admin/orders`, `/admin/reviews`, plus existing `/admin/business/**` and `/admin/promotions/**`.
- **Task 28 — Search & Discovery:** `/search` wired to `GET /api/v1/search/products`, `GET /api/v1/search/suggestions`, `GET /api/v1/search/filters`, `POST /api/v1/search/events` backed by PostgreSQL GIN full-text index (`products_public_search_idx`) and anonymous `search_events` table.
- **Task 29 — Wishlist, Recently Viewed & Verified Reviews:** `/wishlist` (`/api/v1/me/wishlist*`), `RecentlyViewedStrip` (`/api/v1/me/recently-viewed*`), and verified purchase reviews on `/products/[slug]` (`/api/v1/catalogue/products/:productId/reviews`) + moderation queue (`/admin/reviews`, `reviews.moderate`).

## Backend Additions (`apps/api/src/modules/`)
- `search/`: public search, autocomplete, real facet extraction, privacy-conscious event logging.
- `engagement/`: `/me/wishlist*` aliases reusing `CartService`, recently viewed tracking, purchase-verified reviews (requires `DELIVERED`/`COMPLETED` owned order containing product), rating aggregation, MinIO image validation (JPEG/PNG/WebP ≤4 MB, SHA-256), immutable `product_review_audit_events`.
- `admin-overview/`: `GET /api/v1/admin/overview/summary` returning strictly permission-scoped real counts.

## Database Migration
- `apps/api/prisma/migrations/20261219160000_add_tasks_28_29_search_and_engagement/migration.sql` (strictly additive: `search_events`, `products_public_search_idx` GIN index, `recently_viewed_products`, `product_reviews`, `product_review_images`, `product_review_audit_events` + immutable trigger).
