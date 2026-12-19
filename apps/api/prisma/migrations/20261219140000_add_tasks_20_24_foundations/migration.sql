-- Tasks 20–24 additive database foundations:
-- Task 20: AuthOtpChallenge, AuthSession, AuthAuditEvent, CustomerAddress & StaffProfile fields
-- Task 21: Category/Product/ProductVariant/ProductImage metadata fields
-- Task 22: InventoryAlert persistence & acknowledgement
-- Task 24: OrderConfiguration & CustomerOrder cancellation audit columns

-- Enums
CREATE TYPE "AuthOtpPurpose" AS ENUM ('CUSTOMER_REGISTER', 'CUSTOMER_LOGIN', 'MOBILE_CHANGE', 'GUEST_ORDER_VERIFY');

CREATE TYPE "AuthAuditEventType" AS ENUM (
  'OTP_SENT',
  'OTP_VERIFIED',
  'OTP_FAILED',
  'OTP_LOCKED',
  'CUSTOMER_REGISTERED',
  'CUSTOMER_LOGIN_SUCCEEDED',
  'STAFF_LOGIN_SUCCEEDED',
  'STAFF_LOGIN_FAILED',
  'STAFF_ACCOUNT_LOCKED',
  'SESSION_REFRESHED',
  'SESSION_REUSE_DETECTED',
  'SESSION_REVOKED',
  'LOGOUT',
  'LOGOUT_ALL',
  'PROFILE_UPDATED',
  'ADDRESS_CREATED',
  'ADDRESS_UPDATED',
  'ADDRESS_DELETED',
  'CONSENT_UPDATED'
);

CREATE TYPE "InventoryAlertType" AS ENUM (
  'LOW_STOCK',
  'OUT_OF_STOCK',
  'NEAR_EXPIRY',
  'EXPIRED_BATCH',
  'QUARANTINE_AGED'
);

CREATE TYPE "InventoryAlertSeverity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

CREATE TYPE "InventoryAlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- Task 20: CustomerAddress & StaffProfile extensions
ALTER TABLE "customer_addresses"
  ADD COLUMN IF NOT EXISTS "locality" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "district" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "delivery_instructions" VARCHAR(400);

ALTER TABLE "staff_profiles"
  ADD COLUMN IF NOT EXISTS "password_hash" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "password_updated_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "mfa_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "locked_until" TIMESTAMPTZ(6);

-- Task 21: Category, Product, ProductVariant, ProductImage extensions
ALTER TABLE "categories"
  ADD COLUMN IF NOT EXISTS "is_visible" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "seo_title" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "seo_description" VARCHAR(320);

ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "ingredients" TEXT,
  ADD COLUMN IF NOT EXISTS "origin" VARCHAR(200),
  ADD COLUMN IF NOT EXISTS "storage_instructions" TEXT,
  ADD COLUMN IF NOT EXISTS "usage_instructions" TEXT,
  ADD COLUMN IF NOT EXISTS "nutrition_info" JSONB,
  ADD COLUMN IF NOT EXISTS "specifications" JSONB,
  ADD COLUMN IF NOT EXISTS "attributes" JSONB,
  ADD COLUMN IF NOT EXISTS "seo_title" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "seo_description" VARCHAR(320),
  ADD COLUMN IF NOT EXISTS "approved_by_user_id" UUID,
  ADD COLUMN IF NOT EXISTS "approved_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "published_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ(6);

ALTER TABLE "products"
  ADD CONSTRAINT "products_approved_by_user_id_fkey"
  FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "product_variants"
  ADD COLUMN IF NOT EXISTS "compare_at_price_paise" INTEGER,
  ADD COLUMN IF NOT EXISTS "length_mm" INTEGER,
  ADD COLUMN IF NOT EXISTS "width_mm" INTEGER,
  ADD COLUMN IF NOT EXISTS "height_mm" INTEGER,
  ADD COLUMN IF NOT EXISTS "min_order_quantity" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "max_order_quantity" INTEGER,
  ADD COLUMN IF NOT EXISTS "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'APPROVED';

ALTER TABLE "product_variants"
  ADD CONSTRAINT "chk_product_variants_moq_positive" CHECK ("min_order_quantity" >= 1),
  ADD CONSTRAINT "chk_product_variants_compare_price_nonneg" CHECK ("compare_at_price_paise" IS NULL OR "compare_at_price_paise" >= 0),
  ADD CONSTRAINT "chk_product_variants_max_gte_min" CHECK ("max_order_quantity" IS NULL OR "max_order_quantity" >= "min_order_quantity");

ALTER TABLE "product_images"
  ADD COLUMN IF NOT EXISTS "bucket_name" VARCHAR(120),
  ADD COLUMN IF NOT EXISTS "mime_type" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "file_size_bytes" INTEGER,
  ADD COLUMN IF NOT EXISTS "sha256_checksum" VARCHAR(64);

-- Task 24: CustomerOrder cancellation audit extensions
ALTER TABLE "customer_orders"
  ADD COLUMN IF NOT EXISTS "cancellation_reason" VARCHAR(500),
  ADD COLUMN IF NOT EXISTS "cancelled_by_user_id" UUID,
  ADD COLUMN IF NOT EXISTS "cancelled_by_actor_type" "OrderStatusActorType";

ALTER TABLE "customer_orders"
  ADD CONSTRAINT "customer_orders_cancelled_by_user_id_fkey"
  FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Task 20: auth_otp_challenges
CREATE TABLE "auth_otp_challenges" (
  "id" UUID NOT NULL,
  "purpose" "AuthOtpPurpose" NOT NULL,
  "target_mobile" VARCHAR(20) NOT NULL,
  "order_id" UUID,
  "otp_hash" VARCHAR(255) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "max_attempts" INTEGER NOT NULL DEFAULT 5,
  "resend_count" INTEGER NOT NULL DEFAULT 0,
  "cooldown_until" TIMESTAMPTZ(6) NOT NULL,
  "verified_at" TIMESTAMPTZ(6),
  "consumed_at" TIMESTAMPTZ(6),
  "locked_until" TIMESTAMPTZ(6),
  "ip_hash" VARCHAR(128),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "auth_otp_challenges_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "chk_auth_otp_attempt_count_nonneg" CHECK ("attempt_count" >= 0),
  CONSTRAINT "chk_auth_otp_max_attempts_positive" CHECK ("max_attempts" >= 1)
);

CREATE INDEX "auth_otp_challenges_target_mobile_purpose_created_at_idx"
  ON "auth_otp_challenges"("target_mobile", "purpose", "created_at");
CREATE INDEX "auth_otp_challenges_expires_at_idx" ON "auth_otp_challenges"("expires_at");
CREATE INDEX "auth_otp_challenges_order_id_idx" ON "auth_otp_challenges"("order_id");

-- Task 20: auth_sessions
CREATE TABLE "auth_sessions" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "user_type" "UserType" NOT NULL,
  "access_token_jti" VARCHAR(128) NOT NULL,
  "refresh_token_hash" VARCHAR(128) NOT NULL,
  "token_family_id" UUID NOT NULL,
  "rotated_from_session_id" UUID,
  "device_info" VARCHAR(200),
  "ip_address" VARCHAR(64),
  "user_agent" VARCHAR(400),
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "last_refreshed_at" TIMESTAMPTZ(6),
  "revoked_at" TIMESTAMPTZ(6),
  "revocation_reason" VARCHAR(160),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "auth_sessions_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "auth_sessions_access_token_jti_key" ON "auth_sessions"("access_token_jti");
CREATE UNIQUE INDEX "auth_sessions_refresh_token_hash_key" ON "auth_sessions"("refresh_token_hash");
CREATE INDEX "auth_sessions_user_id_revoked_at_expires_at_idx"
  ON "auth_sessions"("user_id", "revoked_at", "expires_at");
CREATE INDEX "auth_sessions_token_family_id_idx" ON "auth_sessions"("token_family_id");
CREATE INDEX "auth_sessions_expires_at_idx" ON "auth_sessions"("expires_at");

-- Task 20: auth_audit_events (immutable)
CREATE TABLE "auth_audit_events" (
  "id" UUID NOT NULL,
  "user_id" UUID,
  "session_id" UUID,
  "event_type" "AuthAuditEventType" NOT NULL,
  "target_ref" VARCHAR(160),
  "ip_address" VARCHAR(64),
  "user_agent" VARCHAR(400),
  "correlation_id" VARCHAR(128),
  "metadata" JSONB,
  "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "auth_audit_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "auth_audit_events_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "auth_audit_events_session_id_fkey"
    FOREIGN KEY ("session_id") REFERENCES "auth_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "auth_audit_events_user_id_recorded_at_idx" ON "auth_audit_events"("user_id", "recorded_at");
CREATE INDEX "auth_audit_events_event_type_recorded_at_idx" ON "auth_audit_events"("event_type", "recorded_at");
CREATE INDEX "auth_audit_events_session_id_idx" ON "auth_audit_events"("session_id");

CREATE OR REPLACE FUNCTION fn_auth_audit_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'auth_audit_events records are immutable and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_auth_audit_events_immutable
  BEFORE UPDATE OR DELETE ON "auth_audit_events"
  FOR EACH ROW EXECUTE FUNCTION fn_auth_audit_immutable();

-- Task 22: inventory_alerts
CREATE TABLE "inventory_alerts" (
  "id" UUID NOT NULL,
  "alert_type" "InventoryAlertType" NOT NULL,
  "severity" "InventoryAlertSeverity" NOT NULL DEFAULT 'WARNING',
  "product_variant_id" UUID NOT NULL,
  "warehouse_id" UUID,
  "inventory_batch_id" UUID,
  "threshold_value" INTEGER,
  "observed_value" INTEGER,
  "message" VARCHAR(500) NOT NULL,
  "alert_status" "InventoryAlertStatus" NOT NULL DEFAULT 'OPEN',
  "dedup_key" VARCHAR(160),
  "acknowledged_by_user_id" UUID,
  "acknowledged_at" TIMESTAMPTZ(6),
  "resolved_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "inventory_alerts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inventory_alerts_product_variant_id_fkey"
    FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inventory_alerts_warehouse_id_fkey"
    FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inventory_alerts_inventory_batch_id_fkey"
    FOREIGN KEY ("inventory_batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "inventory_alerts_acknowledged_by_user_id_fkey"
    FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "inventory_alerts_dedup_key_key" ON "inventory_alerts"("dedup_key");
CREATE INDEX "inventory_alerts_alert_status_severity_created_at_idx"
  ON "inventory_alerts"("alert_status", "severity", "created_at");
CREATE INDEX "inventory_alerts_product_variant_id_alert_type_idx"
  ON "inventory_alerts"("product_variant_id", "alert_type");
CREATE INDEX "inventory_alerts_inventory_batch_id_idx" ON "inventory_alerts"("inventory_batch_id");

-- Task 24: order_configurations
CREATE TABLE "order_configurations" (
  "id" UUID NOT NULL,
  "config_key" VARCHAR(64) NOT NULL DEFAULT 'DEFAULT',
  "business_timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
  "daily_cancellation_window_hours" INTEGER NOT NULL DEFAULT 6,
  "allow_customer_cancellation_before_dispatch" BOOLEAN NOT NULL DEFAULT true,
  "inventory_reservation_expiry_minutes" INTEGER NOT NULL DEFAULT 15,
  "guest_checkout_enabled" BOOLEAN NOT NULL DEFAULT true,
  "updated_by_user_id" UUID,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "order_configurations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "order_configurations_updated_by_user_id_fkey"
    FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "chk_order_config_cancel_window_nonneg" CHECK ("daily_cancellation_window_hours" >= 0),
  CONSTRAINT "chk_order_config_res_expiry_positive" CHECK ("inventory_reservation_expiry_minutes" >= 1)
);

CREATE UNIQUE INDEX "order_configurations_config_key_key" ON "order_configurations"("config_key");
