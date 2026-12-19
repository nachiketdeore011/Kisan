-- Tasks 28–29 additive database foundations:
-- Task 28: privacy-conscious search_events aggregation table
-- Task 29: recently_viewed_products, product_reviews, product_review_images, product_review_audit_events

CREATE TYPE "SearchEventType" AS ENUM ('QUERY', 'SUGGESTION_CLICK', 'PRODUCT_CLICK');

CREATE TYPE "ProductReviewStatus" AS ENUM ('PENDING_MODERATION', 'APPROVED', 'REJECTED', 'HIDDEN');

CREATE TABLE "search_events" (
  "id" UUID NOT NULL,
  "event_type" "SearchEventType" NOT NULL DEFAULT 'QUERY',
  "normalized_query" VARCHAR(160) NOT NULL,
  "result_count" INTEGER NOT NULL DEFAULT 0,
  "clicked_product_id" UUID,
  "category_filter" VARCHAR(140),
  "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "search_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chk_search_events_result_count_nonneg" CHECK ("result_count" >= 0)
);

CREATE INDEX "search_events_normalized_query_recorded_at_idx" ON "search_events"("normalized_query", "recorded_at");
CREATE INDEX "search_events_event_type_recorded_at_idx" ON "search_events"("event_type", "recorded_at");

-- Useful catalogue search indexes for public search performance
CREATE INDEX IF NOT EXISTS "products_public_search_idx"
  ON "products" USING GIN (to_tsvector('english', coalesce("name", '') || ' ' || coalesce("short_description", '') || ' ' || coalesce("description", '')));

CREATE TABLE "recently_viewed_products" (
  "id" UUID NOT NULL,
  "customer_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "viewed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recently_viewed_products_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recently_viewed_products_customer_id_fkey"
    FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "recently_viewed_products_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "recently_viewed_products_customer_id_product_id_key"
  ON "recently_viewed_products"("customer_id", "product_id");
CREATE INDEX "recently_viewed_products_customer_id_viewed_at_idx"
  ON "recently_viewed_products"("customer_id", "viewed_at");
CREATE INDEX "recently_viewed_products_viewed_at_idx" ON "recently_viewed_products"("viewed_at");

CREATE TABLE "product_reviews" (
  "id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "product_variant_id" UUID,
  "customer_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "order_item_id" UUID NOT NULL,
  "rating" INTEGER NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "body" TEXT NOT NULL,
  "is_verified_purchase" BOOLEAN NOT NULL DEFAULT true,
  "moderation_status" "ProductReviewStatus" NOT NULL DEFAULT 'PENDING_MODERATION',
  "rejection_reason" VARCHAR(500),
  "moderated_by_user_id" UUID,
  "moderated_at" TIMESTAMPTZ(6),
  "report_count" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "product_reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chk_product_reviews_rating_range" CHECK ("rating" >= 1 AND "rating" <= 5),
  CONSTRAINT "chk_product_reviews_report_count_nonneg" CHECK ("report_count" >= 0),
  CONSTRAINT "product_reviews_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "product_reviews_customer_id_fkey"
    FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "product_reviews_moderated_by_user_id_fkey"
    FOREIGN KEY ("moderated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "product_reviews_customer_id_product_id_order_id_key"
  ON "product_reviews"("customer_id", "product_id", "order_id");
CREATE INDEX "product_reviews_product_id_moderation_status_created_at_idx"
  ON "product_reviews"("product_id", "moderation_status", "created_at");
CREATE INDEX "product_reviews_moderation_status_created_at_idx"
  ON "product_reviews"("moderation_status", "created_at");
CREATE INDEX "product_reviews_customer_id_created_at_idx"
  ON "product_reviews"("customer_id", "created_at");

CREATE TABLE "product_review_images" (
  "id" UUID NOT NULL,
  "review_id" UUID NOT NULL,
  "bucket_name" VARCHAR(120) NOT NULL,
  "storage_key" VARCHAR(512) NOT NULL,
  "original_filename" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(100) NOT NULL,
  "file_size_bytes" INTEGER NOT NULL,
  "sha256_checksum" VARCHAR(64) NOT NULL,
  "uploaded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_review_images_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_review_images_review_id_fkey"
    FOREIGN KEY ("review_id") REFERENCES "product_reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "product_review_images_storage_key_key" ON "product_review_images"("storage_key");
CREATE INDEX "product_review_images_review_id_idx" ON "product_review_images"("review_id");

CREATE TABLE "product_review_audit_events" (
  "id" UUID NOT NULL,
  "review_id" UUID NOT NULL,
  "action" VARCHAR(64) NOT NULL,
  "previous_status" "ProductReviewStatus",
  "new_status" "ProductReviewStatus",
  "actor_user_id" UUID,
  "reason" VARCHAR(500),
  "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "product_review_audit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_review_audit_events_review_id_fkey"
    FOREIGN KEY ("review_id") REFERENCES "product_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "product_review_audit_events_actor_user_id_fkey"
    FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "product_review_audit_events_review_id_recorded_at_idx"
  ON "product_review_audit_events"("review_id", "recorded_at");

CREATE OR REPLACE FUNCTION fn_product_review_audit_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'product_review_audit_events records are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_product_review_audit_events_immutable
  BEFORE UPDATE OR DELETE ON "product_review_audit_events"
  FOR EACH ROW EXECUTE FUNCTION fn_product_review_audit_immutable();
