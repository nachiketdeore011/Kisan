# Promotions, Coupons & Campaigns Database Schema (`apps/api/prisma/schema.prisma`)

Migrations:
- `20261219120000_add_promotions_and_coupons`
- `20261219120100_add_promotion_constraints_and_triggers`

## New Models

- **`PromotionCampaign`** (`promotion_campaigns`): Stores campaign identity, localized/customer-facing copy, `PromotionType` (12 types), `PromotionCampaignStatus` lifecycle (`DRAFT` → `PENDING_APPROVAL` → `APPROVED` → `SCHEDULED` → `ACTIVE` → `PAUSED` / `EXPIRED` / `REJECTED` / `CANCELLED`), `customerEligibility` (`B2C`, `B2B`, `BOTH`), `priority`, `stackingPolicy`, `stackingGroup`, `allowWholesaleStacking`, usage limits, discount budget cap, and approval metadata.
- **`PromotionRule`** (`promotion_rules`): Eligibility and value definitions supporting products, variants, categories, exclusions, `businessPricingTierId`, `firstOrderOnly` + `firstOrderPolicy`, `customerSegments`, `quantitySlabs`, `bundleDefinition`, and `bogoDefinition`.
- **`Coupon`** (`coupons`): Normalized unique `code`, linked to `PromotionCampaign`, `CouponType`, discount values in bps/paise, `minOrderValuePaise`, `maxDiscountAmountPaise`, `globalUsageLimit`, `perCustomerUsageLimit`, `businessSpecificLimit`, validity window, `CouponStatus`, and `ApprovalStatus`.
- **`PromotionUsage`** (`promotion_usages`): Transactional usage ledger (`AVAILABLE`, `RESERVED`, `CONSUMED`, `RELEASED`, `EXPIRED`) with unique `idempotencyKey`, `reservationExpiresAt`, `discountAmountPaise`, and partial unique indexes (`uq_promotion_usage_order_coupon`, `uq_promotion_usage_order_campaign`) preventing duplicate reservations/consumptions per order.
- **`PromotionUsageHistory`** (`promotion_usage_history`), **`PromotionApprovalHistory`** (`promotion_approval_history`), and **`PromotionAuditEvent`** (`promotion_audit_events`): Append-only tables enforced by PostgreSQL `fn_promotion_history_immutable()` triggers.

## Extended Models

- **`Cart`** & **`CartItem`**: `appliedCouponCode`, `appliedCouponId`, `promotionSnapshot`, `promotionDiscountPaise`, `appliedPromotionId`, `isPromotionalFreeItem`.
- **`CustomerOrder`** & **`OrderItem`**: Immutable order discount snapshots (`appliedCouponCodeSnapshot`, `appliedPromotionSnapshot`, `promotionSavingsPaise`, `originalUnitPricePaise`, `appliedPromotionId`, `appliedCampaignId`, `appliedCouponId`, `discountTypeSnapshot`, `promotionDescriptionSnapshot`, `orderLevelDiscountAllocationPaise`, `isPromotionalFreeItem`).

## Constraints

- Positive/bounded check constraints (`chk_promotion_campaign_dates`, `chk_promotion_campaign_limits`, `chk_promotion_rule_values`, `chk_coupon_dates_and_limits`, `chk_promotion_usage_amount_non_negative`).
- Partial unique indexes preventing duplicate active/consumed usages for the same order+coupon or order+campaign.
- Append-only immutability triggers blocking `UPDATE` and `DELETE` on `promotion_usage_history`, `promotion_approval_history`, and `promotion_audit_events`.
