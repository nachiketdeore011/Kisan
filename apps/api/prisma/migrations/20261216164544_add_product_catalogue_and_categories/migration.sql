-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "PublicationStatus" AS ENUM ('UNPUBLISHED', 'PENDING_APPROVAL', 'PUBLISHED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PackageUnit" AS ENUM ('ML', 'L', 'G', 'KG', 'PCS');

-- CreateEnum
CREATE TYPE "ProductImageType" AS ENUM ('GALLERY', 'PACKAGING', 'NUTRITION', 'LIFESTYLE', 'OTHER');

-- CreateEnum
CREATE TYPE "ProductClaimType" AS ENUM ('CERTIFIED_ORGANIC', 'NATURAL', 'TRADITIONALLY_PROCESSED', 'OTHER_VERIFIED_CLAIM');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ProductChangeType" AS ENUM ('CREATE_PRODUCT', 'UPDATE_DETAILS', 'CHANGE_CATEGORY', 'UPDATE_IMAGES', 'ADD_VARIANT', 'UPDATE_VARIANT', 'DEACTIVATE_PRODUCT');

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "slug" VARCHAR(140) NOT NULL,
    "description" TEXT,
    "parent_id" UUID,
    "image_storage_key" VARCHAR(512),
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "slug" VARCHAR(220) NOT NULL,
    "short_description" VARCHAR(400) NOT NULL,
    "description" TEXT NOT NULL,
    "product_status" "ProductStatus" NOT NULL DEFAULT 'DRAFT',
    "publication_status" "PublicationStatus" NOT NULL DEFAULT 'UNPUBLISHED',
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "created_by_user_id" UUID NOT NULL,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_variants" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "sku" VARCHAR(64) NOT NULL,
    "variant_name" VARCHAR(120) NOT NULL,
    "package_quantity" INTEGER NOT NULL,
    "package_unit" "PackageUnit" NOT NULL,
    "selling_price_paise" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_images" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "storage_key" VARCHAR(512) NOT NULL,
    "original_filename" VARCHAR(255),
    "alt_text" VARCHAR(255) NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "image_type" "ProductImageType" NOT NULL DEFAULT 'GALLERY',
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_certificates" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "certificate_reference" VARCHAR(120) NOT NULL,
    "issuing_authority" VARCHAR(200) NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_until" DATE,
    "document_storage_key" VARCHAR(512) NOT NULL,
    "verification_status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verified_by_user_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_claims" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "claim_type" "ProductClaimType" NOT NULL,
    "description" TEXT NOT NULL,
    "verification_status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "certificate_id" UUID,
    "supporting_document_key" VARCHAR(512),
    "verified_by_user_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_price_history" (
    "id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "previous_price_paise" INTEGER NOT NULL,
    "proposed_price_paise" INTEGER NOT NULL,
    "approved_price_paise" INTEGER,
    "changed_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "change_reason" TEXT NOT NULL,
    "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "effective_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_price_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_change_requests" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "change_type" "ProductChangeType" NOT NULL,
    "revision_number" INTEGER NOT NULL,
    "proposed_payload" JSONB NOT NULL,
    "previous_snapshot" JSONB,
    "change_summary" TEXT NOT NULL,
    "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "rejection_reason" TEXT,
    "submitted_by_user_id" UUID NOT NULL,
    "reviewed_by_user_id" UUID,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMPTZ(6),

    CONSTRAINT "product_change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "categories_slug_key" ON "categories"("slug");

-- CreateIndex
CREATE INDEX "categories_parent_id_display_order_idx" ON "categories"("parent_id", "display_order");

-- CreateIndex
CREATE INDEX "categories_is_active_display_order_idx" ON "categories"("is_active", "display_order");

-- CreateIndex
CREATE UNIQUE INDEX "products_slug_key" ON "products"("slug");

-- CreateIndex
CREATE INDEX "products_category_id_idx" ON "products"("category_id");

-- CreateIndex
CREATE INDEX "products_publication_status_idx" ON "products"("publication_status");

-- CreateIndex
CREATE INDEX "products_product_status_idx" ON "products"("product_status");

-- CreateIndex
CREATE INDEX "products_is_featured_publication_status_product_status_idx" ON "products"("is_featured", "publication_status", "product_status");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_sku_key" ON "product_variants"("sku");

-- CreateIndex
CREATE INDEX "product_variants_product_id_idx" ON "product_variants"("product_id");

-- CreateIndex
CREATE INDEX "product_variants_product_id_is_active_idx" ON "product_variants"("product_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "product_images_storage_key_key" ON "product_images"("storage_key");

-- CreateIndex
CREATE INDEX "product_images_product_id_display_order_idx" ON "product_images"("product_id", "display_order");

-- CreateIndex
CREATE UNIQUE INDEX "product_certificates_document_storage_key_key" ON "product_certificates"("document_storage_key");

-- CreateIndex
CREATE INDEX "product_certificates_product_id_verification_status_idx" ON "product_certificates"("product_id", "verification_status");

-- CreateIndex
CREATE INDEX "product_certificates_valid_until_idx" ON "product_certificates"("valid_until");

-- CreateIndex
CREATE INDEX "product_claims_product_id_verification_status_idx" ON "product_claims"("product_id", "verification_status");

-- CreateIndex
CREATE INDEX "product_claims_verification_status_idx" ON "product_claims"("verification_status");

-- CreateIndex
CREATE INDEX "product_price_history_product_variant_id_effective_at_idx" ON "product_price_history"("product_variant_id", "effective_at");

-- CreateIndex
CREATE INDEX "product_price_history_approval_status_idx" ON "product_price_history"("approval_status");

-- CreateIndex
CREATE INDEX "product_change_requests_approval_status_submitted_at_idx" ON "product_change_requests"("approval_status", "submitted_at");

-- CreateIndex
CREATE INDEX "product_change_requests_submitted_by_user_id_idx" ON "product_change_requests"("submitted_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_change_requests_product_id_revision_number_key" ON "product_change_requests"("product_id", "revision_number");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_images" ADD CONSTRAINT "product_images_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_certificates" ADD CONSTRAINT "product_certificates_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_certificates" ADD CONSTRAINT "product_certificates_verified_by_user_id_fkey" FOREIGN KEY ("verified_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_claims" ADD CONSTRAINT "product_claims_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_claims" ADD CONSTRAINT "product_claims_certificate_id_fkey" FOREIGN KEY ("certificate_id") REFERENCES "product_certificates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_claims" ADD CONSTRAINT "product_claims_verified_by_user_id_fkey" FOREIGN KEY ("verified_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_price_history" ADD CONSTRAINT "product_price_history_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_price_history" ADD CONSTRAINT "product_price_history_changed_by_user_id_fkey" FOREIGN KEY ("changed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_price_history" ADD CONSTRAINT "product_price_history_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_change_requests" ADD CONSTRAINT "product_change_requests_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_change_requests" ADD CONSTRAINT "product_change_requests_submitted_by_user_id_fkey" FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_change_requests" ADD CONSTRAINT "product_change_requests_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Category hierarchy & validation constraints
ALTER TABLE "categories"
  ADD CONSTRAINT "chk_categories_no_self_parent"
  CHECK ("parent_id" IS NULL OR "parent_id" <> "id");

ALTER TABLE "categories"
  ADD CONSTRAINT "chk_categories_slug_format"
  CHECK ("slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$');

ALTER TABLE "categories"
  ADD CONSTRAINT "chk_categories_display_order_non_negative"
  CHECK ("display_order" >= 0);

CREATE OR REPLACE FUNCTION "prevent_category_cycle"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."parent_id" IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW."parent_id" = NEW."id" THEN
    RAISE EXCEPTION 'Category cannot be its own parent.';
  END IF;

  IF EXISTS (
    WITH RECURSIVE ancestors AS (
      SELECT "id", "parent_id"
      FROM "categories"
      WHERE "id" = NEW."parent_id"
      UNION ALL
      SELECT c."id", c."parent_id"
      FROM "categories" c
      INNER JOIN ancestors a ON c."id" = a."parent_id"
    )
    SELECT 1 FROM ancestors WHERE "id" = NEW."id"
  ) THEN
    RAISE EXCEPTION 'Circular category hierarchy is not permitted.';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_categories_prevent_cycle"
BEFORE INSERT OR UPDATE OF "parent_id" ON "categories"
FOR EACH ROW
EXECUTE FUNCTION "prevent_category_cycle"();

-- Product validation constraints
ALTER TABLE "products"
  ADD CONSTRAINT "chk_products_name_non_empty"
  CHECK (length(btrim("name")) > 0);

ALTER TABLE "products"
  ADD CONSTRAINT "chk_products_slug_format"
  CHECK ("slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$');

-- Product variant validation constraints (positive package quantity, integer paise price, INR currency)
ALTER TABLE "product_variants"
  ADD CONSTRAINT "chk_product_variants_quantity_positive"
  CHECK ("package_quantity" > 0);

ALTER TABLE "product_variants"
  ADD CONSTRAINT "chk_product_variants_price_positive"
  CHECK ("selling_price_paise" > 0);

ALTER TABLE "product_variants"
  ADD CONSTRAINT "chk_product_variants_currency_inr"
  CHECK ("currency" = 'INR');

ALTER TABLE "product_variants"
  ADD CONSTRAINT "chk_product_variants_sku_non_empty"
  CHECK (length(btrim("sku")) > 0);

-- Product image constraints: at most one primary image per product
CREATE UNIQUE INDEX "uq_product_images_primary_per_product"
  ON "product_images"("product_id")
  WHERE "is_primary" = true;

ALTER TABLE "product_images"
  ADD CONSTRAINT "chk_product_images_display_order_non_negative"
  CHECK ("display_order" >= 0);

-- Certificate date integrity
ALTER TABLE "product_certificates"
  ADD CONSTRAINT "chk_product_certificates_valid_dates"
  CHECK ("valid_until" IS NULL OR "valid_until" >= "valid_from");

-- Certified organic claims cannot be verified without supporting evidence
ALTER TABLE "product_claims"
  ADD CONSTRAINT "chk_product_claims_organic_requires_evidence"
  CHECK (
    "claim_type" <> 'CERTIFIED_ORGANIC'
    OR "verification_status" <> 'VERIFIED'
    OR ("certificate_id" IS NOT NULL OR "supporting_document_key" IS NOT NULL)
  );

-- Price history audit constraints
ALTER TABLE "product_price_history"
  ADD CONSTRAINT "chk_price_history_prices_positive"
  CHECK (
    "previous_price_paise" > 0
    AND "proposed_price_paise" > 0
    AND ("approved_price_paise" IS NULL OR "approved_price_paise" > 0)
  );

ALTER TABLE "product_price_history"
  ADD CONSTRAINT "chk_price_history_approved_fields"
  CHECK (
    "approval_status" <> 'APPROVED'
    OR ("approved_price_paise" IS NOT NULL AND "approved_by_user_id" IS NOT NULL AND "effective_at" IS NOT NULL)
  );

ALTER TABLE "product_price_history"
  ADD CONSTRAINT "chk_price_history_no_self_approval"
  CHECK ("approved_by_user_id" IS NULL OR "approved_by_user_id" <> "changed_by_user_id");

-- Product change request revision constraints
ALTER TABLE "product_change_requests"
  ADD CONSTRAINT "chk_product_changes_revision_positive"
  CHECK ("revision_number" > 0);

ALTER TABLE "product_change_requests"
  ADD CONSTRAINT "chk_product_changes_rejection_reason"
  CHECK (
    "approval_status" <> 'REJECTED'
    OR ("rejection_reason" IS NOT NULL AND length(btrim("rejection_reason")) > 0)
  );

ALTER TABLE "product_change_requests"
  ADD CONSTRAINT "chk_product_changes_no_self_review"
  CHECK ("reviewed_by_user_id" IS NULL OR "reviewed_by_user_id" <> "submitted_by_user_id");
