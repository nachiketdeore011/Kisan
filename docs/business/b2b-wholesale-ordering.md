# B2B Business Ordering & Wholesale Pricing System (Task 18 — Phases 18.1–18.8)

## Overview

Single-vendor B2B commerce module (`apps/api/src/modules/business`) and Next.js buyer/admin portals (`apps/web/src/app/business/**` and `apps/web/src/app/admin/business/**`) built directly on the existing identity, private MinIO storage, product catalogue, FEFO inventory, online payment (Task 10/11), GST invoicing (Task 13), refund/credit-note (Tasks 12/14), notification (Task 15), and fulfilment (Task 17) foundations.

> [!IMPORTANT]
> All commercial prices, pricing tiers, minimum order values, business eligibility approvals, GSTIN verification status, and category document requirements must come from persisted `MAIN_ADMIN`-approved configuration. No hardcoded production prices, automatic business approvals, COD, or business credit terms are permitted.

## Key Workflows & Controls

1. **Business Registration, Lifecycle & Memberships (Phase 18.1)**:
   - Customers create/update applications (`POST /api/v1/business/applications`, `GET /api/v1/business/application`, `GET/PATCH /api/v1/business/profile`) and submit for review (`POST /api/v1/business/application/submit` / `POST /api/v1/business/applications/submit`).
   - Transitions are enforced centrally by `BusinessLifecycleService` (`DRAFT -> SUBMITTED -> UNDER_REVIEW -> APPROVED | REJECTED | ADDITIONAL_INFORMATION_REQUIRED`, plus `SUSPENDED <-> APPROVED`).
   - Owners manage team memberships (`GET/POST /api/v1/business/memberships`, `DELETE /api/v1/business/memberships/:membershipId`) validated on every protected B2B endpoint.
   - Only `MAIN_ADMIN` can suspend (`POST /api/v1/admin/business/:businessId/suspend`) or reactivate (`POST /api/v1/admin/business/:businessId/reactivate`) business accounts.

2. **Private Business Document Management & Verification (Phase 18.2)**:
   - Private MinIO storage (`kisan-business-private`) stores verification files (`POST/GET /api/v1/business/documents`, `GET /api/v1/business/documents/:documentId`, `GET /api/v1/business/documents/:documentId/download`) with magic-byte checks, malware scan hooks, SHA-256 verification, replacement history, and optional `expiryDate`.
   - Staff document review (`POST /api/v1/admin/business/documents/:documentId/review`) enforces `business.documents.review` (`403 BUSINESS_DOCUMENT_PERMISSION_DENIED` otherwise).

3. **Wholesale Pricing Database & Approval System (Phase 18.3)**:
   - Tiers (`POST/PATCH /api/v1/admin/business/pricing-tiers`, `GET /api/v1/admin/business/pricing-tiers`), variant-level slab proposals (`POST/PATCH /api/v1/admin/business/pricing-rules`), `MAIN_ADMIN` approve/reject (`POST .../approve`, `POST .../reject`), and business tier assignment (`POST /api/v1/admin/business/:businessId/pricing-assignment`) with immutable `BusinessPriceHistory` (`GET /api/v1/admin/business/pricing-history`).

4. **Pricing Engine & Business Catalogue (Phase 18.4)**:
   - Categories (`GET /api/v1/business/catalogue/categories`), catalogue (`GET /api/v1/business/catalogue`), product detail (`GET /api/v1/business/products/:productId`), variant slab pricing (`GET /api/v1/business/products/:productId/variants/:variantId/pricing`), and multi-line authoritative quotes (`POST /api/v1/business/pricing/quote`).
   - Integer paise math with `BigInt` overflow protection (`BusinessPricingService`).

5. **B2B Cart, Checkout & Order Management (Phase 18.5)**:
   - Active business cart (`GET /api/v1/business/cart`, `POST /api/v1/business/cart/items`, `PATCH/DELETE /api/v1/business/cart/items/:itemId` supporting `cartItemId` or `variantId`), preflight validation (`POST /api/v1/business/checkout/validate`), and transactional checkout (`POST /api/v1/business/checkout`, `POST /api/v1/business/orders`) detecting stale quotes (`409 BUSINESS_PRICING_EXPIRED`, `409 BUSINESS_PRICE_CHANGED`) and reserving FEFO stock.

6. **Payment, GST Invoice & Fulfilment Integration (Phase 18.6)**:
   - Advance online payment only through Task 10/11 (`PaymentService`), GST B2B invoicing through Task 13 (`InvoiceService`), fulfilment (`HOME_DELIVERY` / `COMPANY_PICKUP`) through Task 17 (`FulfilmentService`), and customer-safe subroutes (`GET /api/v1/business/orders/:orderId/invoice`, `.../invoice/download`, `.../refunds`, `.../credit-notes`).

7. **Order History & Reordering (Phase 18.7)**:
   - Paginated order history (`GET /api/v1/business/orders`, `GET /api/v1/business/orders/:orderId`) preserved read-only during suspension, plus one-click live-recalculated reorder (`POST /api/v1/business/orders/:orderId/reorder`).

8. **Frontend & Error Contracts (Phase 18.8)**:
   - Customer portal (`apps/web/src/app/business/**`) and Admin portal (`apps/web/src/app/admin/business/**`) using the Modern Premium Natural Brand design tokens (`#1f442e`, `#faf6ee`, `#f3ece0`, `#7a4e24`).
   - Standard error envelope `{ statusCode, code, message, details, requestId, timestamp }` implementing all Section 34 error codes via `BusinessExceptionFilter`.

## Local Testing

```bash
pnpm --filter @kisan/api test
pnpm --filter @kisan/api test:e2e -- --runTestsByPath test/business.e2e-spec.ts
pnpm --filter @kisan/web build
```
