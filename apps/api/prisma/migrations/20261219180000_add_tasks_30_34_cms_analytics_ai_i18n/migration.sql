-- Tasks 30–34 additive database foundations:
-- Task 30: CMS pages, blocks, revisions, approvals, announcements, media assets
-- Task 31: analytics_events & analytics_aggregations
-- Task 32: ai_feature_configs, ai_conversations, ai_messages
-- Task 33: demand_forecast_runs, demand_forecast_results
-- Task 34: locale_configs, product_translations, category_translations, content_page_translations

CREATE TYPE "ContentPageType" AS ENUM (
  'HOMEPAGE', 'BRAND_STORY', 'ABOUT', 'SOURCING', 'QUALITY', 'PRODUCT_EDUCATION',
  'CONTACT', 'FAQ', 'SHIPPING_POLICY', 'REFUND_POLICY', 'PRIVACY_POLICY', 'TERMS',
  'B2B_INFO', 'COLLECTION'
);

CREATE TYPE "ContentPageStatus" AS ENUM (
  'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PUBLISHED', 'SCHEDULED', 'ARCHIVED', 'REJECTED'
);

CREATE TYPE "ContentBlockType" AS ENUM (
  'HERO', 'TEXT', 'IMAGE', 'IMAGE_WITH_TEXT', 'CATEGORY_COLLECTION', 'PRODUCT_COLLECTION',
  'BRAND_STORY', 'QUALITY_INFORMATION', 'ANNOUNCEMENT', 'TESTIMONIAL_COLLECTION',
  'FAQ', 'NEWSLETTER', 'CTA', 'CUSTOM_APPROVED_SECTION'
);

CREATE TYPE "AiMessageRole" AS ENUM ('USER', 'ASSISTANT', 'SYSTEM', 'TOOL');

-- Task 30
CREATE TABLE "media_assets" (
  "id" UUID NOT NULL,
  "bucket_name" VARCHAR(120) NOT NULL,
  "storage_key" VARCHAR(512) NOT NULL,
  "original_filename" VARCHAR(255) NOT NULL,
  "mime_type" VARCHAR(100) NOT NULL,
  "file_size_bytes" INTEGER NOT NULL,
  "width_px" INTEGER,
  "height_px" INTEGER,
  "alt_text" VARCHAR(255) NOT NULL,
  "sha256_checksum" VARCHAR(64) NOT NULL,
  "uploaded_by_user_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "media_assets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "media_assets_uploaded_by_user_id_fkey"
    FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "media_assets_storage_key_key" ON "media_assets"("storage_key");
CREATE INDEX "media_assets_mime_type_idx" ON "media_assets"("mime_type");

CREATE TABLE "content_pages" (
  "id" UUID NOT NULL,
  "title" VARCHAR(200) NOT NULL,
  "slug" VARCHAR(180) NOT NULL,
  "page_type" "ContentPageType" NOT NULL,
  "status" "ContentPageStatus" NOT NULL DEFAULT 'DRAFT',
  "seo_title" VARCHAR(160),
  "seo_description" VARCHAR(320),
  "canonical_path" VARCHAR(255),
  "scheduled_at" TIMESTAMPTZ(6),
  "published_at" TIMESTAMPTZ(6),
  "created_by_user_id" UUID NOT NULL,
  "updated_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "content_pages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_pages_created_by_user_id_fkey"
    FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "content_pages_updated_by_user_id_fkey"
    FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "content_pages_slug_key" ON "content_pages"("slug");
CREATE INDEX "content_pages_status_page_type_idx" ON "content_pages"("status", "page_type");
CREATE INDEX "content_pages_published_at_idx" ON "content_pages"("published_at");

CREATE TABLE "content_blocks" (
  "id" UUID NOT NULL,
  "page_id" UUID NOT NULL,
  "block_type" "ContentBlockType" NOT NULL,
  "config" JSONB NOT NULL DEFAULT '{}',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_visible" BOOLEAN NOT NULL DEFAULT true,
  "starts_at" TIMESTAMPTZ(6),
  "ends_at" TIMESTAMPTZ(6),
  "media_asset_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "content_blocks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_blocks_page_id_fkey"
    FOREIGN KEY ("page_id") REFERENCES "content_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "content_blocks_media_asset_id_fkey"
    FOREIGN KEY ("media_asset_id") REFERENCES "media_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "content_blocks_page_id_sort_order_idx" ON "content_blocks"("page_id", "sort_order");
CREATE INDEX "content_blocks_media_asset_id_idx" ON "content_blocks"("media_asset_id");

CREATE TABLE "content_revisions" (
  "id" UUID NOT NULL,
  "page_id" UUID NOT NULL,
  "revision_number" INTEGER NOT NULL,
  "previous_snapshot" JSONB,
  "updated_snapshot" JSONB NOT NULL,
  "change_description" VARCHAR(500) NOT NULL,
  "author_user_id" UUID NOT NULL,
  "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "content_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_revisions_page_id_fkey"
    FOREIGN KEY ("page_id") REFERENCES "content_pages"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "content_revisions_author_user_id_fkey"
    FOREIGN KEY ("author_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "content_revisions_page_id_revision_number_key" ON "content_revisions"("page_id", "revision_number");
CREATE INDEX "content_revisions_page_id_recorded_at_idx" ON "content_revisions"("page_id", "recorded_at");

CREATE TABLE "content_approval_history" (
  "id" UUID NOT NULL,
  "page_id" UUID NOT NULL,
  "decision" "ApprovalStatus" NOT NULL,
  "reason" VARCHAR(500),
  "proposed_by_user_id" UUID NOT NULL,
  "decided_by_user_id" UUID NOT NULL,
  "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "content_approval_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_approval_history_page_id_fkey"
    FOREIGN KEY ("page_id") REFERENCES "content_pages"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "content_approval_history_proposed_by_user_id_fkey"
    FOREIGN KEY ("proposed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "content_approval_history_decided_by_user_id_fkey"
    FOREIGN KEY ("decided_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "content_approval_history_page_id_recorded_at_idx" ON "content_approval_history"("page_id", "recorded_at");

CREATE TABLE "announcements" (
  "id" UUID NOT NULL,
  "text" VARCHAR(300) NOT NULL,
  "placement" VARCHAR(60) NOT NULL DEFAULT 'TOP_BAR',
  "language" VARCHAR(10) NOT NULL DEFAULT 'en',
  "link_url" VARCHAR(255),
  "priority" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "starts_at" TIMESTAMPTZ(6),
  "ends_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "announcements_placement_language_is_active_idx" ON "announcements"("placement", "language", "is_active");

-- Task 31
CREATE TABLE "analytics_events" (
  "id" UUID NOT NULL,
  "event_type" VARCHAR(80) NOT NULL,
  "session_ref" VARCHAR(128),
  "order_id" UUID,
  "product_id" UUID,
  "order_channel" VARCHAR(16),
  "metadata" JSONB NOT NULL DEFAULT '{}',
  "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "analytics_events_event_type_recorded_at_idx" ON "analytics_events"("event_type", "recorded_at");
CREATE INDEX "analytics_events_order_id_idx" ON "analytics_events"("order_id");
CREATE INDEX "analytics_events_product_id_idx" ON "analytics_events"("product_id");

CREATE TABLE "analytics_aggregations" (
  "id" UUID NOT NULL,
  "metric_type" VARCHAR(80) NOT NULL,
  "period_key" VARCHAR(40) NOT NULL,
  "dimension" VARCHAR(60) NOT NULL DEFAULT 'ALL',
  "dimension_value" VARCHAR(120) NOT NULL DEFAULT 'ALL',
  "metric_value" BIGINT NOT NULL,
  "calculated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "analytics_aggregations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "analytics_aggregations_metric_type_period_key_dimension_dimensi_key"
  ON "analytics_aggregations"("metric_type", "period_key", "dimension", "dimension_value");
CREATE INDEX "analytics_aggregations_metric_type_period_key_idx" ON "analytics_aggregations"("metric_type", "period_key");

-- Task 32
CREATE TABLE "ai_feature_configs" (
  "id" UUID NOT NULL,
  "feature_key" VARCHAR(80) NOT NULL,
  "is_enabled" BOOLEAN NOT NULL DEFAULT false,
  "provider_name" VARCHAR(60) NOT NULL DEFAULT 'DISABLED',
  "model_name" VARCHAR(100),
  "updated_by_user_id" UUID,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ai_feature_configs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ai_feature_configs_feature_key_key" ON "ai_feature_configs"("feature_key");

CREATE TABLE "ai_conversations" (
  "id" UUID NOT NULL,
  "user_id" UUID,
  "session_ref" VARCHAR(128),
  "title" VARCHAR(200) NOT NULL DEFAULT 'Shopping Assistance',
  "language" VARCHAR(10) NOT NULL DEFAULT 'en',
  "is_deleted" BOOLEAN NOT NULL DEFAULT false,
  "deleted_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "ai_conversations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_conversations_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ai_conversations_user_id_is_deleted_updated_at_idx" ON "ai_conversations"("user_id", "is_deleted", "updated_at");

CREATE TABLE "ai_messages" (
  "id" UUID NOT NULL,
  "conversation_id" UUID NOT NULL,
  "role" "AiMessageRole" NOT NULL,
  "content" TEXT NOT NULL,
  "source_references" JSONB,
  "tool_calls" JSONB,
  "latency_ms" INTEGER,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ai_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ai_messages_conversation_id_fkey"
    FOREIGN KEY ("conversation_id") REFERENCES "ai_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ai_messages_conversation_id_created_at_idx" ON "ai_messages"("conversation_id", "created_at");

-- Task 33
CREATE TABLE "demand_forecast_runs" (
  "id" UUID NOT NULL,
  "model_method" VARCHAR(60) NOT NULL,
  "horizon_days" INTEGER NOT NULL,
  "lookback_days" INTEGER NOT NULL,
  "observation_count" INTEGER NOT NULL,
  "mae" DECIMAL(12,4),
  "rmse" DECIMAL(12,4),
  "wape" DECIMAL(12,4),
  "data_quality" VARCHAR(40) NOT NULL,
  "is_approved" BOOLEAN NOT NULL DEFAULT false,
  "approved_by_user_id" UUID,
  "approved_at" TIMESTAMPTZ(6),
  "status" VARCHAR(40) NOT NULL DEFAULT 'COMPLETED',
  "executed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "demand_forecast_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "demand_forecast_runs_approved_by_user_id_fkey"
    FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "demand_forecast_runs_executed_at_idx" ON "demand_forecast_runs"("executed_at");

CREATE TABLE "demand_forecast_results" (
  "id" UUID NOT NULL,
  "run_id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "product_variant_id" UUID NOT NULL,
  "sku" VARCHAR(64) NOT NULL,
  "forecasted_qty" DECIMAL(12,2) NOT NULL,
  "lower_bound_qty" DECIMAL(12,2) NOT NULL,
  "upper_bound_qty" DECIMAL(12,2) NOT NULL,
  "historical_units" INTEGER NOT NULL,
  "current_available" INTEGER NOT NULL,
  "stockout_risk" BOOLEAN NOT NULL DEFAULT false,
  "suggested_reorder_min" INTEGER NOT NULL DEFAULT 0,
  "suggested_reorder_max" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "demand_forecast_results_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "demand_forecast_results_run_id_fkey"
    FOREIGN KEY ("run_id") REFERENCES "demand_forecast_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "demand_forecast_results_run_id_product_variant_id_idx" ON "demand_forecast_results"("run_id", "product_variant_id");
CREATE INDEX "demand_forecast_results_product_id_idx" ON "demand_forecast_results"("product_id");

-- Task 34
CREATE TABLE "locale_configs" (
  "id" UUID NOT NULL,
  "code" VARCHAR(10) NOT NULL,
  "name" VARCHAR(60) NOT NULL,
  "native_name" VARCHAR(80) NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "is_default" BOOLEAN NOT NULL DEFAULT false,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "locale_configs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "locale_configs_code_key" ON "locale_configs"("code");

CREATE TABLE "product_translations" (
  "id" UUID NOT NULL,
  "product_id" UUID NOT NULL,
  "locale" VARCHAR(10) NOT NULL,
  "name" VARCHAR(200) NOT NULL,
  "short_description" VARCHAR(400) NOT NULL,
  "description" TEXT NOT NULL,
  "seo_title" VARCHAR(160),
  "seo_description" VARCHAR(320),
  "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "product_translations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "product_translations_product_id_fkey"
    FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "product_translations_product_id_locale_key" ON "product_translations"("product_id", "locale");
CREATE INDEX "product_translations_locale_approval_status_idx" ON "product_translations"("locale", "approval_status");

CREATE TABLE "category_translations" (
  "id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "locale" VARCHAR(10) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "description" TEXT,
  "seo_title" VARCHAR(160),
  "seo_description" VARCHAR(320),
  "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "category_translations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "category_translations_category_id_fkey"
    FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "category_translations_category_id_locale_key" ON "category_translations"("category_id", "locale");
CREATE INDEX "category_translations_locale_approval_status_idx" ON "category_translations"("locale", "approval_status");

CREATE TABLE "content_page_translations" (
  "id" UUID NOT NULL,
  "page_id" UUID NOT NULL,
  "locale" VARCHAR(10) NOT NULL,
  "title" VARCHAR(200) NOT NULL,
  "seo_title" VARCHAR(160),
  "seo_description" VARCHAR(320),
  "blocks_json" JSONB,
  "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "content_page_translations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "content_page_translations_page_id_fkey"
    FOREIGN KEY ("page_id") REFERENCES "content_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "content_page_translations_page_id_locale_key" ON "content_page_translations"("page_id", "locale");
CREATE INDEX "content_page_translations_locale_approval_status_idx" ON "content_page_translations"("locale", "approval_status");
