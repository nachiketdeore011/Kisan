-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'SMS', 'EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "NotificationCategory" AS ENUM ('TRANSACTIONAL_ORDER', 'TRANSACTIONAL_PAYMENT', 'TRANSACTIONAL_SECURITY', 'OPERATIONAL_ALERT', 'MARKETING');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'FAILED', 'SUPPRESSED');

-- CreateEnum
CREATE TYPE "NotificationAuditEventType" AS ENUM ('PREFERENCES_VIEWED', 'PREFERENCES_UPDATED', 'MARKETING_CONSENT_GRANTED', 'MARKETING_CONSENT_WITHDRAWN', 'MARKETING_CONSENT_DENIED', 'NOTIFICATION_CREATED', 'NOTIFICATION_READ', 'NOTIFICATION_RETRY_REQUESTED', 'NOTIFICATION_DELIVERED', 'NOTIFICATION_FAILED', 'TEMPLATE_CREATED', 'TEMPLATE_UPDATED');

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" UUID NOT NULL,
    "code" VARCHAR(80) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "title_template" VARCHAR(200) NOT NULL,
    "body_template" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "transactional_in_app_enabled" BOOLEAN NOT NULL DEFAULT true,
    "transactional_sms_enabled" BOOLEAN NOT NULL DEFAULT true,
    "transactional_email_enabled" BOOLEAN NOT NULL DEFAULT true,
    "transactional_whatsapp_enabled" BOOLEAN NOT NULL DEFAULT false,
    "marketing_consent_granted" BOOLEAN NOT NULL DEFAULT false,
    "marketing_sms_enabled" BOOLEAN NOT NULL DEFAULT false,
    "marketing_email_enabled" BOOLEAN NOT NULL DEFAULT false,
    "marketing_whatsapp_enabled" BOOLEAN NOT NULL DEFAULT false,
    "marketing_consent_locked" BOOLEAN NOT NULL DEFAULT false,
    "last_consent_source" VARCHAR(80),
    "last_consent_updated_by_user_id" UUID,
    "last_consent_updated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "customer_id" UUID,
    "user_id" UUID,
    "order_id" UUID,
    "template_id" UUID,
    "channel" "NotificationChannel" NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "recipient_masked" VARCHAR(120) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "customer_safe_message" VARCHAR(1000) NOT NULL,
    "contains_sensitive_data" BOOLEAN NOT NULL DEFAULT false,
    "delivery_status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 5,
    "safe_error_code" VARCHAR(80),
    "safe_error_message" VARCHAR(300),
    "provider_name" VARCHAR(40) NOT NULL DEFAULT 'MOCK_DISPATCHER',
    "provider_message_ref" VARCHAR(128),
    "provider_metadata_redacted" JSONB,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "failed_at" TIMESTAMPTZ(6),
    "last_retry_requested_at" TIMESTAMPTZ(6),
    "last_retry_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_delivery_attempts" (
    "id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "provider_name" VARCHAR(40) NOT NULL,
    "status" "NotificationDeliveryStatus" NOT NULL,
    "provider_reference" VARCHAR(128),
    "safe_error_code" VARCHAR(80),
    "safe_error_message" VARCHAR(300),
    "attempted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_delivery_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_audit_events" (
    "id" UUID NOT NULL,
    "notification_id" UUID,
    "preference_id" UUID,
    "template_id" UUID,
    "customer_id" UUID,
    "event_type" "NotificationAuditEventType" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "correlation_id" VARCHAR(128),
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_code_key" ON "notification_templates"("code");

-- CreateIndex
CREATE INDEX "notification_templates_channel_category_is_active_idx" ON "notification_templates"("channel", "category", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "notification_preferences_customer_id_key" ON "notification_preferences"("customer_id");

-- CreateIndex
CREATE INDEX "notifications_customer_id_created_at_idx" ON "notifications"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_customer_id_is_read_created_at_idx" ON "notifications"("customer_id", "is_read", "created_at");

-- CreateIndex
CREATE INDEX "notifications_delivery_status_created_at_idx" ON "notifications"("delivery_status", "created_at");

-- CreateIndex
CREATE INDEX "notifications_category_created_at_idx" ON "notifications"("category", "created_at");

-- CreateIndex
CREATE INDEX "notifications_order_id_idx" ON "notifications"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_delivery_attempts_notification_id_attempt_numb_key" ON "notification_delivery_attempts"("notification_id", "attempt_number");

-- CreateIndex
CREATE INDEX "notification_audit_events_notification_id_recorded_at_idx" ON "notification_audit_events"("notification_id", "recorded_at");

-- CreateIndex
CREATE INDEX "notification_audit_events_customer_id_recorded_at_idx" ON "notification_audit_events"("customer_id", "recorded_at");

-- CreateIndex
CREATE INDEX "notification_audit_events_preference_id_recorded_at_idx" ON "notification_audit_events"("preference_id", "recorded_at");

-- AddForeignKey
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_last_consent_updated_by_user_id_fkey" FOREIGN KEY ("last_consent_updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "notification_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_last_retry_by_user_id_fkey" FOREIGN KEY ("last_retry_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_delivery_attempts" ADD CONSTRAINT "notification_delivery_attempts_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_audit_events" ADD CONSTRAINT "notification_audit_events_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_audit_events" ADD CONSTRAINT "notification_audit_events_preference_id_fkey" FOREIGN KEY ("preference_id") REFERENCES "notification_preferences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_audit_events" ADD CONSTRAINT "notification_audit_events_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "notification_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_audit_events" ADD CONSTRAINT "notification_audit_events_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_audit_events" ADD CONSTRAINT "notification_audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Check Constraints
ALTER TABLE "notifications"
  ADD CONSTRAINT "chk_notifications_valid"
  CHECK (
    "retry_count" >= 0
    AND "max_retries" > 0
    AND (("is_read" = false AND "read_at" IS NULL) OR ("is_read" = true AND "read_at" IS NOT NULL))
  );

ALTER TABLE "notification_delivery_attempts"
  ADD CONSTRAINT "chk_notification_delivery_attempts_valid"
  CHECK ("attempt_number" > 0);

-- Append-Only Immutability Triggers
CREATE OR REPLACE FUNCTION "fn_notification_history_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit and delivery attempt records in table % are immutable and cannot be modified or deleted.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_notification_delivery_attempts_immutable"
BEFORE UPDATE OR DELETE ON "notification_delivery_attempts"
FOR EACH ROW
EXECUTE FUNCTION "fn_notification_history_immutable"();

CREATE TRIGGER "trg_notification_audit_events_immutable"
BEFORE UPDATE OR DELETE ON "notification_audit_events"
FOR EACH ROW
EXECUTE FUNCTION "fn_notification_history_immutable"();
