# Product Catalogue & Category Database Schema (`Task 7`)

## Overview

This schema defines the single-company product catalogue, unlimited hierarchical categories, independent package-size SKUs/variants, image storage references, claims & certifications, immutable price history, and revision-based product change approval workflow.

## Models & Purpose

| Table (`@@map`)           | Model                  | Purpose                                                                                                                                                                                                                   |
| ------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `categories`              | `Category`             | Hierarchical categories & subcategories (`parent_id` self-relation, unique `slug`, `display_order`, `is_active`, optional `image_storage_key`).                                                                           |
| `products`                | `Product`              | Core product metadata (`category_id`, `name`, unique `slug`, `short_description`, `description`, `product_status`, `publication_status`, `is_featured`, `created_by_user_id`, `updated_by_user_id`).                      |
| `product_variants`        | `ProductVariant`       | Independent sellable SKU per fixed package size (`sku`, `variant_name`, `package_quantity`, `package_unit`, `selling_price_paise`, `currency`, `is_active`). Inventory is intentionally excluded and tracked in Task 8.   |
| `product_images`          | `ProductImage`         | Object-storage references (`storage_key`, `original_filename`, `alt_text`, `display_order`, `image_type`, `is_primary`) for MinIO/S3; no binary blobs in PostgreSQL.                                                      |
| `product_certificates`    | `ProductCertificate`   | Third-party/authority certificates (`certificate_reference`, `issuing_authority`, `valid_from`, `valid_until`, `document_storage_key`, `verification_status`, `verified_by_user_id`).                                     |
| `product_claims`          | `ProductClaim`         | Product claims (`CERTIFIED_ORGANIC`, `NATURAL`, `TRADITIONALLY_PROCESSED`, `OTHER_VERIFIED_CLAIM`) with `verification_status`, supporting document/certificate links, and verifier audit fields.                          |
| `product_price_history`   | `ProductPriceHistory`  | Append-only price change proposals & approvals in integer paise (`previous_price_paise`, `proposed_price_paise`, `approved_price_paise`, `changed_by_user_id`, `approved_by_user_id`, `approval_status`, `effective_at`). |
| `product_change_requests` | `ProductChangeRequest` | Revision/snapshot workflow (`change_type`, `revision_number`, `proposed_payload`, `previous_snapshot`, `approval_status`, `rejection_reason`, `submitted_by_user_id`, `reviewed_by_user_id`).                             |

## Key Design Rules

- **Categories & Cycle Prevention:** Unlimited nesting via `parent_id` (`ON DELETE Restrict`). A PostgreSQL trigger (`prevent_category_cycle`) and `chk_categories_no_self_parent` prevent circular parent-child loops at any depth. Deleting categories referenced by products or subcategories is blocked by `ON DELETE Restrict`; deactivate via `is_active = false` instead.
- **SKU & Integer Money Design:** Every package size (`ML`, `L`, `G`, `KG`, `PCS`) is an independent `ProductVariant` row with a unique `sku` and integer `selling_price_paise` (`currency = 'INR'`). No floating-point numbers or hardcoded package sizes are used.
- **Product Images:** At most one primary image per product is enforced at the database level via partial unique index `uq_product_images_primary_per_product`.
- **Claims & Certifications:** `CERTIFIED_ORGANIC` claims cannot be marked `VERIFIED` without a linked `certificate_id` or `supporting_document_key` (`chk_product_claims_organic_requires_evidence`). Natural mineral products (such as pink salt) are never auto-classified as organic.
- **Price History & Change Approvals:** Pending `ProductPriceHistory` and `ProductChangeRequest` rows store proposed changes without altering the published `Product` or `ProductVariant.selling_price_paise` until `MAIN_ADMIN` approves. Self-approval/self-review is blocked by `CHECK` constraints (`approved_by_user_id <> changed_by_user_id`, `reviewed_by_user_id <> submitted_by_user_id`).

## Key Relationships

- `Category` ↔ `Category` (`CategoryHierarchy` self-relation, `ON DELETE Restrict`)
- `Category` → `Product` (`ON DELETE Restrict`)
- `Product` → `ProductVariant`, `ProductClaim`, `ProductCertificate`, `ProductChangeRequest` (`ON DELETE Restrict`)
- `Product` → `ProductImage` (`ON DELETE Cascade`)
- `ProductCertificate` → `ProductClaim` (`ON DELETE SetNull`)
- `ProductVariant` → `ProductPriceHistory` (`ON DELETE Restrict`)
- `User` (from Task 6) → creator, updater, verifier, price proposer/approver, and revision submitter/reviewer audit links

## Key Indexes & PostgreSQL Constraints

- **Unique Indexes:** `categories.slug`, `products.slug`, `product_variants.sku`, `product_images.storage_key`, `product_certificates.document_storage_key`, `(product_id, revision_number)`, plus partial unique `uq_product_images_primary_per_product`.
- **Query Indexes:** `(parent_id, display_order)`, `(is_active, display_order)`, `products(category_id)`, `products(publication_status)`, `products(product_status)`, `products(is_featured, publication_status, product_status)`, `product_variants(product_id)`, `product_variants(product_id, is_active)`, `product_images(product_id, display_order)`, `product_claims(product_id, verification_status)`, `product_claims(verification_status)`, `product_price_history(product_variant_id, effective_at)`, `product_change_requests(approval_status, submitted_at)`.
- **PostgreSQL `CHECK` Constraints & Triggers:**
  - `chk_categories_no_self_parent` + trigger `trg_categories_prevent_cycle`
  - `chk_categories_slug_format`, `chk_products_slug_format`, `chk_products_name_non_empty`
  - `chk_product_variants_quantity_positive` (`package_quantity > 0`), `chk_product_variants_price_positive` (`selling_price_paise > 0`), `chk_product_variants_currency_inr`
  - `chk_product_certificates_valid_dates` (`valid_until IS NULL OR valid_until >= valid_from`)
  - `chk_product_claims_organic_requires_evidence`
  - `chk_price_history_prices_positive`, `chk_price_history_approved_fields`, `chk_price_history_no_self_approval`
  - `chk_product_changes_revision_positive`, `chk_product_changes_rejection_reason`, `chk_product_changes_no_self_review`

## Migration Commands

```bash
pnpm db:validate
pnpm db:generate
pnpm db:migrate:dev
pnpm db:migrate:status
```
