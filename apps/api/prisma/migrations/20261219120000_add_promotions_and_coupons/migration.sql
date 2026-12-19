-- CreateEnum
CREATE TYPE "PromotionType" AS ENUM ('PERCENTAGE_DISCOUNT', 'FIXED_AMOUNT_DISCOUNT', 'FIRST_ORDER_DISCOUNT', 'PRODUCT_DISCOUNT', 'CATEGORY_DISCOUNT', 'MINIMUM_ORDER_DISCOUNT', 'QUANTITY_BASED_DISCOUNT', 'BUNDLE_DISCOUNT', 'BUY_ONE_GET_ONE', 'FESTIVAL_CAMPAIGN', 'AUTOMATIC_CART_DISCOUNT', 'COUPON_CODE_DISCOUNT');

-- CreateEnum
CREATE TYPE "PromotionCampaignStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'EXPIRED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CouponStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ACTIVE', 'PAUSED', 'EXPIRED', 'REVOKED');

-- CreateEnum
CREATE TYPE "CouponType" AS ENUM ('PERCENTAGE', 'FIXED_AMOUNT', 'FIRST_ORDER', 'BUNDLE', 'BUY_ONE_GET_ONE');

-- CreateEnum
CREATE TYPE "PromotionCustomerEligibility" AS ENUM ('B2C', 'B2B', 'BOTH');

-- CreateEnum
CREATE TYPE "PromotionStackingPolicy" AS ENUM ('EXCLUSIVE', 'STACKABLE_WITH_LINE_OFFERS', 'STACKABLE_WITH_COUPON', 'STACKABLE_WITH_WHOLESALE', 'STACKABLE_ALL');

-- CreateEnum
CREATE TYPE "PromotionDiscountValueType" AS ENUM ('PERCENTAGE', 'FIXED_PAISE', 'FIXED_BUNDLE_PRICE_PAISE', 'FREE_ITEMS');

-- CreateEnum
CREATE TYPE "PromotionUsageStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'CONSUMED', 'RELEASED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PromotionAuditEventType" AS ENUM ('CAMPAIGN_CREATED', 'CAMPAIGN_UPDATED', 'CAMPAIGN_SUBMITTED', 'CAMPAIGN_APPROVED', 'CAMPAIGN_REJECTED', 'CAMPAIGN_ACTIVATED', 'CAMPAIGN_PAUSED', 'CAMPAIGN_CANCELLED', 'COUPON_CREATED', 'COUPON_UPDATED', 'COUPON_APPROVED', 'COUPON_PAUSED', 'COUPON_REVOKED', 'COUPON_APPLIED_TO_CART', 'COUPON_REMOVED_FROM_CART', 'USAGE_RESERVED', 'USAGE_CONSUMED', 'USAGE_RELEASED', 'USAGE_EXPIRED');

-- AlterTable
ALTER TABLE "cart_items" ADD COLUMN     "applied_promotion_id" UUID,
ADD COLUMN     "is_promotional_free_item" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "promotion_discount_paise" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "carts" ADD COLUMN     "applied_coupon_code" VARCHAR(64),
ADD COLUMN     "applied_coupon_id" UUID,
ADD COLUMN     "promotion_snapshot" JSONB;

-- AlterTable
ALTER TABLE "customer_orders" ADD COLUMN     "applied_coupon_code_snapshot" VARCHAR(64),
ADD COLUMN     "applied_promotion_snapshot" JSONB,
ADD COLUMN     "promotion_savings_paise" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "applied_campaign_id" UUID,
ADD COLUMN     "applied_coupon_id" UUID,
ADD COLUMN     "applied_promotion_id" UUID,
ADD COLUMN     "discount_type_snapshot" VARCHAR(64),
ADD COLUMN     "is_promotional_free_item" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "order_level_discount_allocation_paise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "original_unit_price_paise" INTEGER,
ADD COLUMN     "promotion_description_snapshot" VARCHAR(300);

-- CreateTable
CREATE TABLE "promotion_campaigns" (
    "id" UUID NOT NULL,
    "campaign_code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(180) NOT NULL,
    "internal_description" TEXT,
    "customer_description" TEXT NOT NULL,
    "localized_content" JSONB,
    "campaign_type" "PromotionType" NOT NULL,
    "status" "PromotionCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "customer_eligibility" "PromotionCustomerEligibility" NOT NULL DEFAULT 'B2C',
    "applicable_languages" "PreferredLanguage"[] DEFAULT ARRAY['ENGLISH']::"PreferredLanguage"[],
    "priority" INTEGER NOT NULL DEFAULT 100,
    "stacking_policy" "PromotionStackingPolicy" NOT NULL DEFAULT 'EXCLUSIVE',
    "stacking_group" VARCHAR(64),
    "allow_wholesale_stacking" BOOLEAN NOT NULL DEFAULT false,
    "is_automatic" BOOLEAN NOT NULL DEFAULT false,
    "is_customer_visible" BOOLEAN NOT NULL DEFAULT true,
    "global_usage_limit" INTEGER,
    "per_customer_usage_limit" INTEGER,
    "max_total_discount_budget_paise" INTEGER,
    "created_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "pause_reason" TEXT,
    "cancelled_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "promotion_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_rules" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "rule_name" VARCHAR(180) NOT NULL,
    "rule_type" "PromotionType" NOT NULL,
    "discount_value_type" "PromotionDiscountValueType" NOT NULL,
    "discount_bps" INTEGER,
    "discount_amount_paise" INTEGER,
    "max_discount_amount_paise" INTEGER,
    "min_order_value_paise" INTEGER,
    "min_order_quantity" INTEGER,
    "max_order_quantity" INTEGER,
    "customer_eligibility" "PromotionCustomerEligibility" NOT NULL DEFAULT 'B2C',
    "applicable_product_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "applicable_variant_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "applicable_category_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "excluded_product_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "excluded_variant_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "business_pricing_tier_id" UUID,
    "first_order_only" BOOLEAN NOT NULL DEFAULT false,
    "first_order_policy" VARCHAR(64),
    "customer_segments" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "quantity_slabs" JSONB,
    "bundle_definition" JSONB,
    "bogo_definition" JSONB,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "priority" INTEGER NOT NULL DEFAULT 100,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "promotion_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupons" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "description" VARCHAR(300),
    "campaign_id" UUID NOT NULL,
    "coupon_type" "CouponType" NOT NULL,
    "discount_value_type" "PromotionDiscountValueType" NOT NULL,
    "discount_bps" INTEGER,
    "discount_amount_paise" INTEGER,
    "min_order_value_paise" INTEGER,
    "max_discount_amount_paise" INTEGER,
    "global_usage_limit" INTEGER,
    "per_customer_usage_limit" INTEGER,
    "business_specific_limit" INTEGER,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "status" "CouponStatus" NOT NULL DEFAULT 'DRAFT',
    "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "case_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "created_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "rejection_reason" TEXT,
    "pause_reason" TEXT,
    "revoked_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_usages" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "rule_id" UUID,
    "coupon_id" UUID,
    "customer_id" UUID,
    "business_profile_id" UUID,
    "cart_id" UUID,
    "order_id" UUID,
    "idempotency_key" VARCHAR(128),
    "discount_amount_paise" INTEGER NOT NULL,
    "usage_status" "PromotionUsageStatus" NOT NULL DEFAULT 'RESERVED',
    "reservation_expires_at" TIMESTAMPTZ(6),
    "reserved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumed_at" TIMESTAMPTZ(6),
    "released_at" TIMESTAMPTZ(6),
    "expired_at" TIMESTAMPTZ(6),
    "release_reason" VARCHAR(300),
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "promotion_usages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_usage_history" (
    "id" UUID NOT NULL,
    "usage_id" UUID NOT NULL,
    "previous_status" "PromotionUsageStatus",
    "new_status" "PromotionUsageStatus" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" TEXT,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotion_usage_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_approval_history" (
    "id" UUID NOT NULL,
    "campaign_id" UUID,
    "coupon_id" UUID,
    "proposed_change_summary" VARCHAR(300) NOT NULL,
    "previous_config" JSONB,
    "new_config" JSONB NOT NULL,
    "decision" "ApprovalStatus" NOT NULL,
    "reason" TEXT,
    "proposed_by_user_id" UUID NOT NULL,
    "decided_by_user_id" UUID NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotion_approval_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_audit_events" (
    "id" UUID NOT NULL,
    "campaign_id" UUID,
    "coupon_id" UUID,
    "usage_id" UUID,
    "order_id" UUID,
    "event_type" "PromotionAuditEventType" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "correlation_id" VARCHAR(128),
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promotion_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "promotion_campaigns_campaign_code_key" ON "promotion_campaigns"("campaign_code");

-- CreateIndex
CREATE INDEX "promotion_campaigns_status_starts_at_ends_at_idx" ON "promotion_campaigns"("status", "starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "promotion_campaigns_approval_status_customer_eligibility_idx" ON "promotion_campaigns"("approval_status", "customer_eligibility");

-- CreateIndex
CREATE INDEX "promotion_campaigns_priority_idx" ON "promotion_campaigns"("priority");

-- CreateIndex
CREATE INDEX "promotion_rules_campaign_id_is_active_approval_status_idx" ON "promotion_rules"("campaign_id", "is_active", "approval_status");

-- CreateIndex
CREATE INDEX "promotion_rules_rule_type_idx" ON "promotion_rules"("rule_type");

-- CreateIndex
CREATE INDEX "promotion_rules_business_pricing_tier_id_idx" ON "promotion_rules"("business_pricing_tier_id");

-- CreateIndex
CREATE UNIQUE INDEX "coupons_code_key" ON "coupons"("code");

-- CreateIndex
CREATE INDEX "coupons_campaign_id_status_is_active_idx" ON "coupons"("campaign_id", "status", "is_active");

-- CreateIndex
CREATE INDEX "coupons_starts_at_ends_at_idx" ON "coupons"("starts_at", "ends_at");

-- CreateIndex
CREATE INDEX "coupons_approval_status_idx" ON "coupons"("approval_status");

-- CreateIndex
CREATE UNIQUE INDEX "promotion_usages_idempotency_key_key" ON "promotion_usages"("idempotency_key");

-- CreateIndex
CREATE INDEX "promotion_usages_campaign_id_usage_status_idx" ON "promotion_usages"("campaign_id", "usage_status");

-- CreateIndex
CREATE INDEX "promotion_usages_coupon_id_usage_status_idx" ON "promotion_usages"("coupon_id", "usage_status");

-- CreateIndex
CREATE INDEX "promotion_usages_customer_id_coupon_id_usage_status_idx" ON "promotion_usages"("customer_id", "coupon_id", "usage_status");

-- CreateIndex
CREATE INDEX "promotion_usages_business_profile_id_coupon_id_usage_status_idx" ON "promotion_usages"("business_profile_id", "coupon_id", "usage_status");

-- CreateIndex
CREATE INDEX "promotion_usages_order_id_usage_status_idx" ON "promotion_usages"("order_id", "usage_status");

-- CreateIndex
CREATE INDEX "promotion_usages_usage_status_reservation_expires_at_idx" ON "promotion_usages"("usage_status", "reservation_expires_at");

-- CreateIndex
CREATE INDEX "promotion_usage_history_usage_id_recorded_at_idx" ON "promotion_usage_history"("usage_id", "recorded_at");

-- CreateIndex
CREATE INDEX "promotion_approval_history_campaign_id_recorded_at_idx" ON "promotion_approval_history"("campaign_id", "recorded_at");

-- CreateIndex
CREATE INDEX "promotion_approval_history_coupon_id_recorded_at_idx" ON "promotion_approval_history"("coupon_id", "recorded_at");

-- CreateIndex
CREATE INDEX "promotion_audit_events_campaign_id_recorded_at_idx" ON "promotion_audit_events"("campaign_id", "recorded_at");

-- CreateIndex
CREATE INDEX "promotion_audit_events_coupon_id_recorded_at_idx" ON "promotion_audit_events"("coupon_id", "recorded_at");

-- CreateIndex
CREATE INDEX "promotion_audit_events_usage_id_recorded_at_idx" ON "promotion_audit_events"("usage_id", "recorded_at");

-- CreateIndex
CREATE INDEX "promotion_audit_events_order_id_recorded_at_idx" ON "promotion_audit_events"("order_id", "recorded_at");

-- CreateIndex
CREATE INDEX "promotion_audit_events_event_type_recorded_at_idx" ON "promotion_audit_events"("event_type", "recorded_at");

-- CreateIndex
CREATE INDEX "carts_applied_coupon_id_idx" ON "carts"("applied_coupon_id");

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_applied_coupon_id_fkey" FOREIGN KEY ("applied_coupon_id") REFERENCES "coupons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_campaigns" ADD CONSTRAINT "promotion_campaigns_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_campaigns" ADD CONSTRAINT "promotion_campaigns_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "promotion_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_rules" ADD CONSTRAINT "promotion_rules_business_pricing_tier_id_fkey" FOREIGN KEY ("business_pricing_tier_id") REFERENCES "business_pricing_tiers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "promotion_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usages" ADD CONSTRAINT "promotion_usages_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "promotion_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usages" ADD CONSTRAINT "promotion_usages_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "promotion_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usages" ADD CONSTRAINT "promotion_usages_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usages" ADD CONSTRAINT "promotion_usages_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usages" ADD CONSTRAINT "promotion_usages_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usages" ADD CONSTRAINT "promotion_usages_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usages" ADD CONSTRAINT "promotion_usages_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usage_history" ADD CONSTRAINT "promotion_usage_history_usage_id_fkey" FOREIGN KEY ("usage_id") REFERENCES "promotion_usages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_usage_history" ADD CONSTRAINT "promotion_usage_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_approval_history" ADD CONSTRAINT "promotion_approval_history_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "promotion_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_approval_history" ADD CONSTRAINT "promotion_approval_history_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_approval_history" ADD CONSTRAINT "promotion_approval_history_proposed_by_user_id_fkey" FOREIGN KEY ("proposed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_approval_history" ADD CONSTRAINT "promotion_approval_history_decided_by_user_id_fkey" FOREIGN KEY ("decided_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_audit_events" ADD CONSTRAINT "promotion_audit_events_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "promotion_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_audit_events" ADD CONSTRAINT "promotion_audit_events_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_audit_events" ADD CONSTRAINT "promotion_audit_events_usage_id_fkey" FOREIGN KEY ("usage_id") REFERENCES "promotion_usages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_audit_events" ADD CONSTRAINT "promotion_audit_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotion_audit_events" ADD CONSTRAINT "promotion_audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

