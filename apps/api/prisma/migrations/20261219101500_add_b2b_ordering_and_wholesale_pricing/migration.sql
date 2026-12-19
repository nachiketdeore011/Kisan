-- CreateEnum
CREATE TYPE "BusinessAccountStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "BusinessDocumentReviewStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "OrderChannel" AS ENUM ('B2C', 'B2B');

-- CreateEnum
CREATE TYPE "BusinessAuditEventType" AS ENUM ('APPLICATION_CREATED', 'APPLICATION_SUBMITTED', 'APPLICATION_UNDER_REVIEW', 'APPLICATION_APPROVED', 'APPLICATION_REJECTED', 'APPLICATION_INFO_REQUESTED', 'APPLICATION_RESUBMITTED', 'PROFILE_UPDATED', 'ACCOUNT_SUSPENDED', 'ACCOUNT_REACTIVATED', 'DOCUMENT_UPLOADED', 'DOCUMENT_REPLACED', 'DOCUMENT_APPROVED', 'DOCUMENT_REJECTED', 'PRICING_TIER_CREATED', 'PRICING_TIER_UPDATED', 'PRICING_RULE_PROPOSED', 'PRICING_RULE_APPROVED', 'PRICING_RULE_REJECTED', 'PRICING_RULE_DEACTIVATED', 'PRICING_ASSIGNED', 'CATEGORY_CONFIG_UPDATED', 'COMMERCE_CONFIG_UPDATED', 'BUSINESS_CONTROLS_UPDATED', 'CART_UPDATED', 'ORDER_CREATED', 'ORDER_REORDERED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BusinessDocumentType" ADD VALUE 'GST_REGISTRATION_CERTIFICATE';
ALTER TYPE "BusinessDocumentType" ADD VALUE 'BUSINESS_REGISTRATION_CERTIFICATE';
ALTER TYPE "BusinessDocumentType" ADD VALUE 'SHOP_ESTABLISHMENT_CERTIFICATE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BusinessType" ADD VALUE 'RETAIL_STORE';
ALTER TYPE "BusinessType" ADD VALUE 'GROCERY_STORE';
ALTER TYPE "BusinessType" ADD VALUE 'DISTRIBUTOR';
ALTER TYPE "BusinessType" ADD VALUE 'RESTAURANT';
ALTER TYPE "BusinessType" ADD VALUE 'HOTEL';
ALTER TYPE "BusinessType" ADD VALUE 'FOOD_BUSINESS';
ALTER TYPE "BusinessType" ADD VALUE 'INSTITUTIONAL_BUYER';

-- AlterEnum
ALTER TYPE "BusinessVerificationStatus" ADD VALUE 'ADDITIONAL_INFORMATION_REQUIRED';

-- DropIndex
DROP INDEX "carts_customer_id_status_idx";

-- AlterTable
ALTER TABLE "business_documents" ADD COLUMN     "bucket_name" VARCHAR(120),
ADD COLUMN     "rejection_reason" TEXT,
ADD COLUMN     "replaces_document_id" UUID,
ADD COLUMN     "review_status" "BusinessDocumentReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(6),
ADD COLUMN     "reviewed_by_user_id" UUID,
ADD COLUMN     "sha256_checksum" VARCHAR(64),
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "business_profiles" ADD COLUMN     "account_status" "BusinessAccountStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "additional_info_request_reason" TEXT,
ADD COLUMN     "admin_notes" TEXT,
ADD COLUMN     "allow_retail_price_fallback" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "allowed_category_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "allowed_postal_codes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "approved_at" TIMESTAMPTZ(6),
ADD COLUMN     "approved_by_user_id" UUID,
ADD COLUMN     "billing_address_line_1" VARCHAR(255),
ADD COLUMN     "billing_address_line_2" VARCHAR(255),
ADD COLUMN     "billing_city" VARCHAR(100),
ADD COLUMN     "billing_country" VARCHAR(2),
ADD COLUMN     "billing_pin_code" VARCHAR(10),
ADD COLUMN     "billing_state" VARCHAR(100),
ADD COLUMN     "billing_state_code" VARCHAR(2),
ADD COLUMN     "business_category_code" VARCHAR(64),
ADD COLUMN     "contact_phone_verified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "default_delivery_address_id" UUID,
ADD COLUMN     "display_name" VARCHAR(200),
ADD COLUMN     "gst_registration_type" VARCHAR(64),
ADD COLUMN     "gstin_verified" BOOLEAN,
ADD COLUMN     "max_order_quantity" INTEGER,
ADD COLUMN     "min_order_value_paise" INTEGER,
ADD COLUMN     "restricted_category_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "state_code" VARCHAR(2),
ADD COLUMN     "suspended_at" TIMESTAMPTZ(6),
ADD COLUMN     "suspended_by_user_id" UUID,
ADD COLUMN     "suspension_reason" TEXT;

-- AlterTable
ALTER TABLE "cart_items" ADD COLUMN     "pricing_rule_id" UUID,
ADD COLUMN     "quoted_unit_price_paise" INTEGER;

-- AlterTable
ALTER TABLE "carts" ADD COLUMN     "business_profile_id" UUID,
ADD COLUMN     "order_channel" "OrderChannel" NOT NULL DEFAULT 'B2C';

-- AlterTable
ALTER TABLE "customer_orders" ADD COLUMN     "business_order_snapshot" JSONB,
ADD COLUMN     "business_profile_id" UUID,
ADD COLUMN     "order_channel" "OrderChannel" NOT NULL DEFAULT 'B2C';

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "business_variant_price_tier_id" UUID,
ADD COLUMN     "pricing_source" VARCHAR(40);

-- CreateTable
CREATE TABLE "business_commerce_configurations" (
    "id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "default_min_order_value_paise" INTEGER,
    "default_max_order_quantity" INTEGER,
    "allow_retail_price_fallback_default" BOOLEAN NOT NULL DEFAULT false,
    "allowed_category_ids_global" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "max_document_size_bytes" INTEGER NOT NULL DEFAULT 5242880,
    "allowed_document_mime_types" JSONB NOT NULL DEFAULT '["application/pdf","image/jpeg","image/png","image/webp"]',
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_commerce_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_category_configs" (
    "id" UUID NOT NULL,
    "code" VARCHAR(64) NOT NULL,
    "display_name" VARCHAR(120) NOT NULL,
    "business_type" "BusinessType" NOT NULL,
    "required_document_types" "BusinessDocumentType"[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_category_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_variant_commercial_controls" (
    "id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "min_order_quantity" INTEGER NOT NULL DEFAULT 1,
    "max_order_quantity" INTEGER,
    "is_b2b_orderable" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_variant_commercial_controls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_pricing_tiers" (
    "id" UUID NOT NULL,
    "tier_code" VARCHAR(64) NOT NULL,
    "tier_name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "applicable_business_categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "created_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_pricing_tiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_variant_price_tiers" (
    "id" UUID NOT NULL,
    "pricing_tier_id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "min_quantity" INTEGER NOT NULL,
    "max_quantity" INTEGER,
    "unit_price_paise" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "change_reason" TEXT NOT NULL,
    "rejection_reason" TEXT,
    "proposed_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_variant_price_tiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_pricing_assignments" (
    "id" UUID NOT NULL,
    "business_profile_id" UUID NOT NULL,
    "pricing_tier_id" UUID NOT NULL,
    "assigned_by_user_id" UUID NOT NULL,
    "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "assignment_reason" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "business_pricing_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_price_history" (
    "id" UUID NOT NULL,
    "variant_price_tier_id" UUID NOT NULL,
    "pricing_tier_id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "previous_price_paise" INTEGER,
    "new_price_paise" INTEGER NOT NULL,
    "min_quantity" INTEGER NOT NULL,
    "max_quantity" INTEGER,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "action" VARCHAR(32) NOT NULL,
    "change_reason" TEXT NOT NULL,
    "proposed_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_price_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_application_status_history" (
    "id" UUID NOT NULL,
    "business_profile_id" UUID NOT NULL,
    "previous_status" "BusinessVerificationStatus",
    "new_status" "BusinessVerificationStatus" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" TEXT,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_application_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_audit_events" (
    "id" UUID NOT NULL,
    "business_profile_id" UUID,
    "order_id" UUID,
    "pricing_tier_id" UUID,
    "variant_price_tier_id" UUID,
    "document_id" UUID,
    "event_type" "BusinessAuditEventType" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "correlation_id" VARCHAR(128),
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "business_category_configs_code_key" ON "business_category_configs"("code");

-- CreateIndex
CREATE INDEX "business_category_configs_business_type_is_active_idx" ON "business_category_configs"("business_type", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "business_variant_commercial_controls_product_variant_id_key" ON "business_variant_commercial_controls"("product_variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "business_pricing_tiers_tier_code_key" ON "business_pricing_tiers"("tier_code");

-- CreateIndex
CREATE INDEX "business_pricing_tiers_is_active_effective_from_effective_t_idx" ON "business_pricing_tiers"("is_active", "effective_from", "effective_to");

-- CreateIndex
CREATE INDEX "business_variant_price_tiers_pricing_tier_id_product_varian_idx" ON "business_variant_price_tiers"("pricing_tier_id", "product_variant_id", "approval_status", "is_active");

-- CreateIndex
CREATE INDEX "business_variant_price_tiers_product_variant_id_effective_f_idx" ON "business_variant_price_tiers"("product_variant_id", "effective_from", "effective_to");

-- CreateIndex
CREATE INDEX "business_pricing_assignments_business_profile_id_is_active__idx" ON "business_pricing_assignments"("business_profile_id", "is_active", "approval_status");

-- CreateIndex
CREATE INDEX "business_pricing_assignments_pricing_tier_id_idx" ON "business_pricing_assignments"("pricing_tier_id");

-- CreateIndex
CREATE INDEX "business_price_history_product_variant_id_pricing_tier_id_c_idx" ON "business_price_history"("product_variant_id", "pricing_tier_id", "created_at");

-- CreateIndex
CREATE INDEX "business_price_history_variant_price_tier_id_created_at_idx" ON "business_price_history"("variant_price_tier_id", "created_at");

-- CreateIndex
CREATE INDEX "business_application_status_history_business_profile_id_rec_idx" ON "business_application_status_history"("business_profile_id", "recorded_at");

-- CreateIndex
CREATE INDEX "business_audit_events_business_profile_id_recorded_at_idx" ON "business_audit_events"("business_profile_id", "recorded_at");

-- CreateIndex
CREATE INDEX "business_audit_events_order_id_recorded_at_idx" ON "business_audit_events"("order_id", "recorded_at");

-- CreateIndex
CREATE INDEX "business_audit_events_event_type_recorded_at_idx" ON "business_audit_events"("event_type", "recorded_at");

-- CreateIndex
CREATE INDEX "business_documents_business_profile_id_review_status_idx" ON "business_documents"("business_profile_id", "review_status");

-- CreateIndex
CREATE INDEX "business_profiles_account_status_idx" ON "business_profiles"("account_status");

-- CreateIndex
CREATE INDEX "business_profiles_approved_by_user_id_idx" ON "business_profiles"("approved_by_user_id");

-- CreateIndex
CREATE INDEX "carts_customer_id_status_order_channel_idx" ON "carts"("customer_id", "status", "order_channel");

-- CreateIndex
CREATE INDEX "carts_business_profile_id_status_idx" ON "carts"("business_profile_id", "status");

-- CreateIndex
CREATE INDEX "customer_orders_business_profile_id_created_at_idx" ON "customer_orders"("business_profile_id", "created_at");

-- CreateIndex
CREATE INDEX "customer_orders_order_channel_created_at_idx" ON "customer_orders"("order_channel", "created_at");

-- AddForeignKey
ALTER TABLE "business_profiles" ADD CONSTRAINT "business_profiles_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_profiles" ADD CONSTRAINT "business_profiles_suspended_by_user_id_fkey" FOREIGN KEY ("suspended_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_profiles" ADD CONSTRAINT "business_profiles_default_delivery_address_id_fkey" FOREIGN KEY ("default_delivery_address_id") REFERENCES "customer_addresses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_documents" ADD CONSTRAINT "business_documents_replaces_document_id_fkey" FOREIGN KEY ("replaces_document_id") REFERENCES "business_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_orders" ADD CONSTRAINT "customer_orders_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_commerce_configurations" ADD CONSTRAINT "business_commerce_configurations_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_category_configs" ADD CONSTRAINT "business_category_configs_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_variant_commercial_controls" ADD CONSTRAINT "business_variant_commercial_controls_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_variant_commercial_controls" ADD CONSTRAINT "business_variant_commercial_controls_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_pricing_tiers" ADD CONSTRAINT "business_pricing_tiers_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_pricing_tiers" ADD CONSTRAINT "business_pricing_tiers_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_variant_price_tiers" ADD CONSTRAINT "business_variant_price_tiers_pricing_tier_id_fkey" FOREIGN KEY ("pricing_tier_id") REFERENCES "business_pricing_tiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_variant_price_tiers" ADD CONSTRAINT "business_variant_price_tiers_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_variant_price_tiers" ADD CONSTRAINT "business_variant_price_tiers_proposed_by_user_id_fkey" FOREIGN KEY ("proposed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_variant_price_tiers" ADD CONSTRAINT "business_variant_price_tiers_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_pricing_assignments" ADD CONSTRAINT "business_pricing_assignments_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_pricing_assignments" ADD CONSTRAINT "business_pricing_assignments_pricing_tier_id_fkey" FOREIGN KEY ("pricing_tier_id") REFERENCES "business_pricing_tiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_pricing_assignments" ADD CONSTRAINT "business_pricing_assignments_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_pricing_assignments" ADD CONSTRAINT "business_pricing_assignments_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_price_history" ADD CONSTRAINT "business_price_history_variant_price_tier_id_fkey" FOREIGN KEY ("variant_price_tier_id") REFERENCES "business_variant_price_tiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_price_history" ADD CONSTRAINT "business_price_history_pricing_tier_id_fkey" FOREIGN KEY ("pricing_tier_id") REFERENCES "business_pricing_tiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_price_history" ADD CONSTRAINT "business_price_history_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_price_history" ADD CONSTRAINT "business_price_history_proposed_by_user_id_fkey" FOREIGN KEY ("proposed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_price_history" ADD CONSTRAINT "business_price_history_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_application_status_history" ADD CONSTRAINT "business_application_status_history_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_application_status_history" ADD CONSTRAINT "business_application_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_audit_events" ADD CONSTRAINT "business_audit_events_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_audit_events" ADD CONSTRAINT "business_audit_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_audit_events" ADD CONSTRAINT "business_audit_events_pricing_tier_id_fkey" FOREIGN KEY ("pricing_tier_id") REFERENCES "business_pricing_tiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_audit_events" ADD CONSTRAINT "business_audit_events_variant_price_tier_id_fkey" FOREIGN KEY ("variant_price_tier_id") REFERENCES "business_variant_price_tiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_audit_events" ADD CONSTRAINT "business_audit_events_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "business_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_audit_events" ADD CONSTRAINT "business_audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

