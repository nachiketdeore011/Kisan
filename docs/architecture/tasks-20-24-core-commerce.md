# Tasks 20–24: Core Identity, Catalogue, Inventory, Cart & Orders

This document summarizes the modular monolith implementation covering Tasks 20–24, reusing existing Prisma models, RBAC permissions, payment/webhook/refund modules, promotions engine, fulfilment rules, notifications, and MinIO object storage.

## Task 20 — Authentication, Customer Accounts & Identity (`apps/api/src/modules/auth/`)
- **Prisma extensions**: `AuthOtpChallenge`, `AuthSession`, `AuthAuditEvent` (immutable trigger `trg_auth_audit_events_immutable`), optional `CustomerAddress` fields (`locality`, `district`, `deliveryInstructions`), and optional `StaffProfile` fields (`passwordHash`, `passwordUpdatedAt`, `mfaEnabled`, `failedLoginAttempts`, `lockedUntil`).
- **OTP & session security**:
  - CSPRNG 6-digit OTPs hashed with HMAC-SHA256 (`authTokenSecret`) and compared via `timingSafeEqual`.
  - Cooldown (30s), rate limit (5 challenges / 15m), attempt cap (5), lockout (15m). Plaintext OTPs are never stored or logged; `devOtp` is returned only when `NODE_ENV !== 'production' && AUTH_EXPOSE_DEV_OTP === 'true'`.
  - Rotating opaque refresh tokens stored as SHA-256 hashes; reuse detection revokes the entire `tokenFamilyId` and logs `SESSION_REUSE_DETECTED`.
  - Backward-compatible `ActorContextGuard`: enforces `AuthSession` revocation whenever a token includes `sid`/`jti`.
  - Staff passwords hashed with Node built-in `scrypt` + random salt; lockout after 5 failed attempts.
- **Endpoints**: `POST /api/v1/auth/customer/{send-otp,verify-otp}`, `POST /api/v1/auth/staff/login`, `POST /api/v1/auth/{refresh,logout,logout-all}`, `POST /api/v1/auth/guest-order/{send-otp,verify-otp}`, `GET/PATCH /api/v1/me`, `GET/POST/PATCH/DELETE /api/v1/me/addresses(/:addressId)`, `PATCH /api/v1/me/addresses/:addressId/default`, `GET/DELETE /api/v1/me/sessions(/:sessionId)`, `GET/PATCH /api/v1/me/consents`.

## Task 21 — Product Catalogue & Administration (`apps/api/src/modules/catalogue/`)
- **Reused models**: `Category`, `Product`, `ProductVariant`, `ProductImage`, `ProductClaim`, `ProductCertificate`, `ProductPriceHistory`, `ProductChangeRequest` with additive metadata/SEO/approval columns.
- **Invariants**:
  - Circular-parent protection and unique slugs on categories.
  - Draft -> Pending Approval -> Approved (`MAIN_ADMIN`) -> Published workflow requiring at least one active approved variant.
  - Certified organic claims require a verified, non-expired `ProductCertificate` before publishing; mineral products (e.g. pink salt) are never auto-classified as organic.
  - Price changes go through `ProductPriceHistory` proposals requiring `MAIN_ADMIN` (`catalogue.pricing.approve`).
  - Product images validated (`image/jpeg`, `image/png`, `image/webp`, max 5 MB, SHA-256 checksum) and stored in MinIO (no binary blobs in PostgreSQL).
- **Endpoints**: Public `GET /api/v1/catalogue/{categories,categories/:slug,products,products/:slug,products/:productId/variants,products/:productId/recommendations}`; Admin `/api/v1/admin/catalogue/**`.

## Task 22 — Inventory & Warehouse Operations (`apps/api/src/modules/inventory/`)
- **Reused models**: `Supplier`, `Warehouse`, `WarehouseLocation`, `PurchaseReceipt`, `PurchaseReceiptItem`, `InventoryBatch`, `InventoryInspection`, `InventoryBalance`, `StockMovement`, `InventoryReservation`, `InventoryAlertSetting`, plus persisted `InventoryAlert` with deduplication (`dedupKey`).
- **Concurrency**: `InventoryStockService.allocateAndReserveFefoTx` locks candidate `inventory_balances` rows using `FOR UPDATE OF ib` ordered by FEFO (`expiry_date ASC NULLS LAST`) with FIFO fallback (`received_date ASC`), preventing overselling and negative stock.
- **Endpoints**: `/api/v1/admin/inventory/{receipts,batches,balances,movements,adjustments,transfers,alerts}`.

## Task 23 — Shopping Cart & Wishlist (`apps/api/src/modules/cart/`)
- **Reused models**: `Cart`, `CartItem`, `Wishlist`, `WishlistItem`; delegates authenticated promotion pricing to Task 19 `PromotionService` and live availability to `InventoryStockService`.
- **Guest & merge rules**: Guest carts use `x-guest-cart-token` (stored as SHA-256 hash). No inventory is reserved on cart add. `POST /api/v1/cart/merge` recalculates authoritative retail prices and rejects B2B/cross-business merges.
- **Endpoints**: `GET/DELETE /api/v1/cart`, `POST /api/v1/cart/items`, `PATCH/DELETE /api/v1/cart/items/:itemId`, `POST /api/v1/cart/{validate,merge}`, `GET /api/v1/wishlist`, `POST /api/v1/wishlist/items`, `DELETE /api/v1/wishlist/items/:itemId`, `POST /api/v1/wishlist/items/:itemId/move-to-cart`.

## Task 24 — Order Management & B2C Checkout (`apps/api/src/modules/orders/`)
- **Reused models**: `CustomerOrder`, `OrderItem`, `OrderAddress`, `OrderStatusHistory`, `OrderFulfilment`, plus `OrderConfiguration` (configurable 6-hour `Asia/Kolkata` cancellation window, 15m reservation expiry, guest checkout toggle).
- **Transaction boundary**: Order creation, FEFO stock reservation, promotion usage reservation, snapshots, and cart conversion run inside one PostgreSQL transaction. External payment initiation (`PaymentService.initiatePayment`) runs strictly **outside** the database transaction.
- **Endpoints**: Customer/guest `POST /api/v1/checkout/{validate,}`, `GET /api/v1/orders`, `GET /api/v1/orders/:orderId`, `GET /api/v1/orders/:orderId/{timeline,payment-status}`, `POST /api/v1/orders/:orderId/{cancel,reorder}`; Admin `/api/v1/admin/orders/**`.

## Minimal Frontend Screens (`apps/web`)
- `/account`, `/products`, `/products/[slug]`, `/checkout`, `/orders`, `/admin/catalogue`, `/admin/inventory` (reusing `/cart`, `/offers`, and existing `business-api.ts` helpers; `apps/web/src/app/page.tsx` preserved).

## Environment Placeholders (no secrets committed)
- `AUTH_TOKEN_SECRET` (min 32 chars)
- `AUTH_EXPOSE_DEV_OTP=false` (set `true` only in local dev/test when inspecting OTPs)
