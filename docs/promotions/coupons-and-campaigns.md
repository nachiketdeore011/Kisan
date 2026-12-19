# Coupons, Discounts & Promotional Campaign Management System (Task 19)

## Overview

Single-vendor promotion module (`apps/api/src/modules/promotions`) integrated directly with existing B2C & B2B carts (`Cart`, `CartItem`), checkout (`CustomerOrder`, `OrderItem`), FEFO inventory reservations, Task 10/11 online payments, Task 13 GST invoicing, Task 15 notifications, BullMQ background expiry worker (`apps/worker/src/promotion.worker.ts`), and Next.js storefront/admin UI (`apps/web/src/app/{offers,cart,admin/promotions}/**`).

> [!IMPORTANT]
> No production coupon codes, discounts, or festival dates are hardcoded. Every campaign and coupon must be persisted, approved by `MAIN_ADMIN`, and calculated authoritatively on the backend in integer paise.

## Supported Promotion Types

`PERCENTAGE_DISCOUNT`, `FIXED_AMOUNT_DISCOUNT`, `FIRST_ORDER_DISCOUNT`, `PRODUCT_DISCOUNT`, `CATEGORY_DISCOUNT`, `MINIMUM_ORDER_DISCOUNT`, `QUANTITY_BASED_DISCOUNT`, `BUNDLE_DISCOUNT`, `BUY_ONE_GET_ONE`, `FESTIVAL_CAMPAIGN`, `AUTOMATIC_CART_DISCOUNT`, `COUPON_CODE_DISCOUNT`.

## Deterministic Calculation Order & Stacking

1. Load authoritative retail unit prices or approved B2B wholesale slab prices.
2. Validate campaign approval, active window, B2C/B2B eligibility, and wholesale stacking permission (`allowWholesaleStacking`).
3. Apply line-level product/variant/category discounts.
4. Apply quantity-slab and complete bundle discounts.
5. Apply BOGO discounts (with stock validation for reward items).
6. Evaluate explicit coupon code (global/per-customer/business usage checks).
7. Apply order-level automatic offers.
8. Enforce `PromotionStackingPolicy` (`EXCLUSIVE`, `STACKABLE_WITH_LINE_OFFERS`, `STACKABLE_WITH_COUPON`, `STACKABLE_WITH_WHOLESALE`, `STACKABLE_ALL`) and mutually exclusive `stackingGroup`.
9. Allocate order-level discounts proportionally in integer paise without negative line totals or lost remainders.
10. Feed `orderDiscountAmountPaise` and line allocations to Task 13 `GstCalculatorService` (no second GST engine).

## Permissions

- `promotions.read`: View campaigns, coupons, and history.
- `promotions.manage`: Create/update draft campaigns and coupons, submit for approval.
- `promotions.approve`: `MAIN_ADMIN` only — approve/reject campaigns and coupons.
- `promotions.pause`: Pause/cancel campaigns, pause/revoke coupons.
- `promotions.analytics.read`: Aggregate campaign/redemption analytics.
- `promotions.usage.read`: Inspect usage reservation and consumption ledger.

## API Surface

### Customer
- `GET /api/v1/promotions/active`
- `POST /api/v1/promotions/validate`
- `POST /api/v1/cart/coupon/apply`
- `DELETE /api/v1/cart/coupon`
- `GET /api/v1/cart/promotions`
- `GET /api/v1/cart`, `POST /api/v1/cart/items`, `DELETE /api/v1/cart/items/:itemId`, `POST /api/v1/cart/checkout`

### Admin
- `POST/GET /api/v1/admin/promotions/campaigns`, `GET/PATCH /api/v1/admin/promotions/campaigns/:campaignId`
- `POST /api/v1/admin/promotions/campaigns/:campaignId/{submit,approve,reject,pause,cancel}`
- `POST/GET /api/v1/admin/promotions/coupons`, `GET/PATCH /api/v1/admin/promotions/coupons/:couponId`
- `POST /api/v1/admin/promotions/coupons/:couponId/{approve,pause,revoke}`
- `GET /api/v1/admin/promotions/usage`, `GET /api/v1/admin/promotions/analytics`, `GET /api/v1/admin/promotions/:promotionId/history`

## Usage Reservation & Payment Integration

- `RESERVED` rows are created transactionally at checkout under `SELECT ... FOR UPDATE` row locks on both `promotion_campaigns` and `coupons`.
- `PaymentRepository.confirmOrderFromVerifiedPayment` atomically transitions `RESERVED` → `CONSUMED` when online payment capture succeeds.
- `PaymentService.expirePayment` / `cancelPayment` release active reservations (`RELEASED`).
- `PromotionBullWorker` sweeps abandoned `RESERVED` entries past `reservationExpiresAt` (`EXPIRED`) and synchronizes scheduled/expired campaign statuses.

## Local Testing

```bash
pnpm --filter @kisan/api test -- --testPathPatterns=modules/promotions
pnpm --filter @kisan/api test:e2e -- --runTestsByPath test/promotions.e2e-spec.ts
pnpm --filter @kisan/worker test
pnpm --filter @kisan/web build
```
