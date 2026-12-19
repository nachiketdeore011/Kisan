# Identity & Access Control Database Schema (`Task 6`)

## Overview

This schema defines identity, customer profiles, customer delivery addresses, B2B business verification, internal staff RBAC, and GDPR/DPDP-aligned consent tracking for the single-company Indian natural foods e-commerce platform.

## Tables & Purpose

| Table (`@@map`)      | Model              | Purpose                                                                                                                                                                                     |
| -------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`              | `User`             | Core authentication identity (`cognito_sub`, `mobile_number`, `email`, `account_status`, `user_type`, `last_login_at`). Never stores plaintext passwords or OTPs.                           |
| `customer_profiles`  | `CustomerProfile`  | Customer-specific personal details (`full_name`, optional `date_of_birth`, `preferred_language` in `ENGLISH`/`MARATHI`/`HINDI`, JSON `preferences`).                                        |
| `customer_addresses` | `CustomerAddress`  | Multiple delivery addresses per customer with ownership FK (`customer_id`) and partial unique index enforcing at most one default address per customer.                                     |
| `business_profiles`  | `BusinessProfile`  | Optional B2B verification record per `CustomerProfile` (`business_name`, `business_type`, optional `gstin`, address, contacts, `verification_status`, `requires_advance_payment`).          |
| `business_documents` | `BusinessDocument` | Metadata & secure object-storage keys (`storage_key`) for verification files. Binary files are never stored in PostgreSQL.                                                                  |
| `staff_profiles`     | `StaffProfile`     | Internal employee profile (`full_name`, `employee_ref`, `department`, `staff_status`) linked 1:1 to `User`.                                                                                 |
| `roles`              | `Role`             | Canonical RBAC roles (`MAIN_ADMIN`, `OPERATIONS_MANAGER`, `PRODUCT_MANAGER`, `INVENTORY_MANAGER`, `WAREHOUSE_STAFF`, `CUSTOMER_SUPPORT`, `MARKETING_STAFF`, `READ_ONLY_ANALYST`).           |
| `permissions`        | `Permission`       | Stable permission identifiers (`identifier`, `resource`, `action`, `is_financial`, `is_admin_only`).                                                                                        |
| `user_roles`         | `UserRole`         | Many-to-many assignment between `User` and `Role`, recording `assigned_by_user_id` with a CHECK constraint preventing self-granting.                                                        |
| `role_permissions`   | `RolePermission`   | Many-to-many mapping between `Role` and `Permission`.                                                                                                                                       |
| `consent_records`    | `ConsentRecord`    | Immutable append-only consent audit log per user (`PRIVACY_NOTICE`, `PERSONALIZED_RECOMMENDATIONS`, `MARKETING_COMMUNICATIONS`) with `GRANTED`/`WITHDRAWN`, `policy_version`, and `source`. |

## Key Relationships

- **Authentication Provider Mapping:** `User` isolates authentication identity (`cognito_sub` unique when non-null, unique `mobile_number`, unique nullable `email`) from domain profiles (`CustomerProfile` 1:1 and `StaffProfile` 1:1).
- **Customer vs. Business Account Model:** Every customer (B2C or B2B) has a `CustomerProfile`. B2B customers additionally hold one `BusinessProfile` (`customer_id` unique). Business pricing is gated to `verification_status = 'APPROVED'`, and `chk_business_profiles_advance_payment` enforces `requires_advance_payment = true` (no credit terms).
- **Customer Address Isolation:** `CustomerAddress` is scoped to `customer_id` with `@@unique([id, customer_id])` so future order/checkout foreign keys can reference both `id` and `customer_id`, preventing cross-customer address access.
- **Staff Role Structure:** Staff members link via `User` -> `UserRole` -> `Role` -> `RolePermission` -> `Permission`. Multiple roles per staff user are supported. `chk_user_roles_no_self_grant` prevents a staff member from assigning roles to themselves (`assigned_by_user_id <> user_id`). Financial and admin-only permissions are explicitly tagged (`is_financial`, `is_admin_only`).
- **Consent Structure:** Each consent change appends a `ConsentRecord` row rather than overwriting a global boolean, preserving full historical consent state per `consent_type` and `policy_version`.

## Database Constraints & Deletion Behavior

- **Restrictive Deletion (`ON DELETE Restrict`):** Used on `User` -> `CustomerProfile`, `StaffProfile`, `BusinessProfile`, `UserRole`, and `ConsentRecord` to protect audit trails and customer history from accidental cascade deletion.
- **Partial Unique Index (`uq_customer_addresses_default_per_customer`):** Guarantees at most one `is_default = true` row per `customer_id`.
- **PostgreSQL `CHECK` Constraints:**
  - `chk_business_profiles_advance_payment`: `requires_advance_payment = true`
  - `chk_business_profiles_gstin_format`: validates Indian 15-character GSTIN format when present
  - `chk_business_documents_file_size_positive`: `file_size_bytes > 0`
  - `chk_user_roles_no_self_grant`: `assigned_by_user_id IS NULL OR assigned_by_user_id <> user_id`

## Migration Commands

```bash
# Validate Prisma schema
pnpm db:validate

# Generate Prisma Client
pnpm db:generate

# Create and apply a development migration
pnpm db:migrate:dev

# Inspect migration status
pnpm db:migrate:status
```
