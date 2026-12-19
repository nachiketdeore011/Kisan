# B2B Business Ordering & Wholesale Pricing Schema (`apps/api/prisma/schema.prisma`)

Migrations:
- `20261219101500_add_b2b_ordering_and_wholesale_pricing`
- `20261219101600_add_b2b_constraints_and_triggers`
- `20261219110000_add_b2b_memberships_and_phase_extensions`

## Extended & New Models

- **`BusinessProfile`** (`business_profiles`): Extended with `displayName`, `businessCategoryCode`, `gstRegistrationType`, explicit `gstinVerified`, state/billing address snapshots, `defaultDeliveryAddressId`, `accountStatus` (`PENDING`, `ACTIVE`, `SUSPENDED`, `REJECTED`), `verificationStatus` (`DRAFT`, `SUBMITTED`, `UNDER_REVIEW`, `ADDITIONAL_INFORMATION_REQUIRED`, `APPROVED`, `REJECTED`, `SUSPENDED`), approval/suspension audit metadata, and per-business commercial limits (`minOrderValuePaise`, `maxOrderQuantity`, `allowedCategoryIds`, `restrictedCategoryIds`, `allowedPostalCodes`, `allowRetailPriceFallback`). `requires_advance_payment = true` remains enforced at the database level.
- **`BusinessUserMembership`** (`business_user_memberships`): Multi-user business access control linking `BusinessProfile` and `User` with `membershipRole` (`OWNER`, `BUYER`, `FINANCE`, `VIEWER`), `membershipStatus` (`ACTIVE`, `INVITED`, `REVOKED`), `grantedPermissions`, and revocation audit timestamps (`@@unique([businessProfileId, userId])`).
- **`BusinessDocument`** (`business_documents`): Tracks private MinIO `bucketName`/`storageKey`, `sha256Checksum`, `expiryDate`, `reviewStatus` (`PENDING_REVIEW`, `APPROVED`, `VERIFIED`, `REJECTED`, `SUPERSEDED`), reviewer metadata, `rejectionReason`, `replacesDocumentId`, and `version`.
- **`BusinessCommerceConfiguration`** (`business_commerce_configurations`): Single-active global B2B policy (`uq_business_commerce_config_single_active`).
- **`BusinessCategoryConfig`** (`business_category_configs`): Admin-configurable business classifications and required `BusinessDocumentType[]` lists.
- **`BusinessVariantCommercialControl`** (`business_variant_commercial_controls`): Per-variant B2B `minOrderQuantity`, `maxOrderQuantity`, and `isB2bOrderable` toggle.
- **`BusinessPricingTier`** (`business_pricing_tiers`), **`BusinessVariantPriceTier`** (`business_variant_price_tiers`), **`BusinessPricingAssignment`** (`business_pricing_assignments`), and **`BusinessPriceHistory`** (`business_price_history`): Variant-level quantity breakpoints in integer paise with `ApprovalStatus` gating (`PENDING` proposals require `MAIN_ADMIN` approval) and immutable price & quantity change history (`previousMinQuantity`, `previousMaxQuantity`, `previousPricePaise`, `newPricePaise`).
- **`Cart` / `CartItem` / `CustomerOrder` / `OrderItem`**: Extended with `orderChannel` (`B2C` vs `B2B`), `businessProfileId`, immutable `businessOrderSnapshot`, `businessVariantPriceTierId`, and `pricingSource` (`WHOLESALE_TIER` or `RETAIL_FALLBACK`).
- **`BusinessApplicationStatusHistory`** & **`BusinessAuditEvent`**: Append-only tables enforced by PostgreSQL `fn_business_history_immutable()` triggers.
