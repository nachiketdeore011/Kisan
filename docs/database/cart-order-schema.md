# Shopping Cart, Wishlist & Customer Order Database Schema (`Task 9`)

## Overview

This schema defines registered & guest shopping carts, wishlists, customer orders (both `DAILY` and `SUNDAY_PREORDER`), immutable historical order item & address snapshots, append-only order status history, and home-delivery / company-pickup fulfilment records for the single-company Indian natural foods e-commerce platform.

## Models & Purpose

| Table (`@@map`)        | Model                | Purpose                                                                                                                                                                                                                                              |
| ---------------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `carts`                | `Cart`               | Registered customer carts (`customer_id`) and guest carts (`guest_token_hash` + required `expires_at`).                                                                                                                                              |
| `cart_items`           | `CartItem`           | Variant quantities inside a cart (`@@unique([cart_id, product_variant_id])`). Stores no authoritative price.                                                                                                                                         |
| `wishlists`            | `Wishlist`           | Saved product lists belonging to registered `CustomerProfile` accounts.                                                                                                                                                                              |
| `wishlist_items`       | `WishlistItem`       | Saved products (`@@unique([wishlist_id, product_id])`) referencing `Product` with `ON DELETE Restrict`.                                                                                                                                              |
| `customer_orders`      | `CustomerOrder`      | Authoritative order header with unpredictable `order_number`, optional `idempotency_key`, registered or guest buyer fields, `order_type`, `order_status` (separate from payment status), Sunday preorder fields, and integer-paise financial totals. |
| `order_items`          | `OrderItem`          | Immutable line-item snapshots (`sku_snapshot`, `product_name_snapshot`, `variant_name_snapshot`, `package_size_snapshot`, `unit_selling_price_paise`, `product_snapshot` JSON) preserving historical details even if products change later.          |
| `order_addresses`      | `OrderAddress`       | Immutable delivery address snapshot captured at checkout (isolated from future `CustomerAddress` edits; optional when `COMPANY_PICKUP` is selected).                                                                                                 |
| `order_status_history` | `OrderStatusHistory` | Immutable chronological audit log of every order status transition (`previous_status`, `new_status`, `actor_type`, `actor_user_id`, `is_customer_visible`, `metadata`).                                                                              |
| `order_fulfilments`    | `OrderFulfilment`    | Fulfilment method (`HOME_DELIVERY` or `COMPANY_PICKUP`), requested date, delivery slot reference, and pickup warehouse/snapshot.                                                                                                                     |

## Key Design Rules

- **Cart Ownership & Security:**
  - `chk_carts_owner_exclusive` enforces mutually exclusive ownership: either `customer_id IS NOT NULL` or `guest_token_hash IS NOT NULL`, never both or neither.
  - Partial unique index `uq_carts_active_customer` guarantees at most one `ACTIVE` cart per registered customer.
  - Guest carts store only a SHA-256 hash (`guest_token_hash`) and must specify an `expires_at` timestamp (`chk_carts_guest_requires_expiry`).
  - `CartItem` intentionally stores no price column (`selling_price_paise` is always calculated server-side from `ProductVariant` during checkout) and limits quantity via `chk_cart_items_quantity_bounds` (`1..100`).
  - Adding items to a cart never reserves inventory; formal `InventoryReservation` rows are linked only at checkout (`InventoryReservation.customer_order_id`).
- **Cart Merging Readiness:**
  - `carts` supports transitioning a guest cart to `CONVERTED`/`ABANDONED` while merging `cart_items` into the customer's active cart (enforcing `@@unique([cart_id, product_variant_id])`, quantity bounds, and active product/variant re-validation in the backend).
- **Historical Order & Address Snapshots:**
  - `OrderItem` snapshots SKU, product name, variant name, package size, unit price in integer paise, tax/discount allocations, and full `product_snapshot` JSON so future catalog updates never rewrite past orders.
  - `OrderAddress` and `OrderStatusHistory` are protected by PostgreSQL `BEFORE UPDATE` immutability triggers (`trg_order_addresses_immutable`, `trg_order_status_history_immutable`).
- **Sunday Preorder Support:**
  - `CustomerOrder` distinguishes `DAILY` vs. `SUNDAY_PREORDER`, defaults `business_timezone` to `Asia/Kolkata`, and requires `target_sunday_date`, `preorder_cutoff_at`, and `preorder_created_at` whenever `order_type = 'SUNDAY_PREORDER'` (`chk_customer_orders_sunday_preorder_fields`), leaving Friday cutoff policy computation configurable in backend services.
- **Fulfilment Separation:**
  - `OrderFulfilment` supports `HOME_DELIVERY` and `COMPANY_PICKUP`, linking optionally to Task 8's `Warehouse` (`pickup_warehouse_id`) and enforcing pickup details via `chk_order_fulfilments_pickup_info`.

## Key Relationships

- `CustomerProfile` (Task 6) → `Cart`, `Wishlist`, `CustomerOrder` (`ON DELETE Restrict` on `Cart`/`CustomerOrder`, `Cascade` on `Wishlist`)
- `Product` (Task 7) → `WishlistItem` (`ON DELETE Restrict`)
- `ProductVariant` (Task 7) → `CartItem` (`ON DELETE Restrict`), `OrderItem` (`ON DELETE SetNull` when retained)
- `Warehouse` (Task 8) → `OrderFulfilment.pickupWarehouse` (`ON DELETE Restrict`)
- `CustomerOrder` → `InventoryReservation` (Task 8, `customer_order_id`, `ON DELETE Restrict`)
- `CustomerOrder` → `OrderItem`, `OrderAddress`, `OrderStatusHistory`, `OrderFulfilment` (`ON DELETE Restrict`)

## Constraints & Indexes

- **Unique Constraints / Partial Unique Indexes:** `carts.guest_token_hash`, `uq_carts_active_customer`, `cart_items(cart_id, product_variant_id)`, `wishlists(customer_id, name)`, `wishlist_items(wishlist_id, product_id)`, `customer_orders.order_number`, `customer_orders.idempotency_key`, `customer_orders.source_cart_id`, `order_addresses.order_id`, `order_fulfilments.order_id`.
- **Query Indexes:** `carts(customer_id, status)`, `carts(status)`, `carts(expires_at)`, `cart_items(product_variant_id)`, `customer_orders(customer_id, created_at)`, `customer_orders(guest_mobile_number, created_at)`, `customer_orders(order_status, created_at)`, `customer_orders(order_type, target_sunday_date)`, `customer_orders(created_at)`, `order_items(order_id)`, `order_items(product_variant_id)`, `order_status_history(order_id, recorded_at)`, `inventory_reservations(customer_order_id)`.
- **PostgreSQL `CHECK` Constraints & Triggers:**
  - `chk_carts_owner_exclusive`, `chk_carts_guest_requires_expiry`, `chk_cart_items_quantity_bounds`
  - `chk_customer_orders_owner_present`, `chk_customer_orders_currency_inr`, `chk_customer_orders_amounts_non_negative`, `chk_customer_orders_total_equation`, `chk_customer_orders_sunday_preorder_fields`
  - `chk_order_items_quantity_positive`, `chk_order_items_money_valid`
  - `chk_order_status_history_transition`, `chk_order_fulfilments_pickup_info`
  - Immutability triggers: `trg_order_addresses_immutable`, `trg_order_status_history_immutable`, `trg_order_items_immutable`

## Migration Instructions

```bash
pnpm db:validate
pnpm db:generate
pnpm db:migrate:dev
pnpm db:migrate:status
```
