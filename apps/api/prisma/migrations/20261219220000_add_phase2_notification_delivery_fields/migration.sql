-- Phase 2: Additive notification delivery status and idempotency/callback tracking columns.
ALTER TYPE "NotificationDeliveryStatus" ADD VALUE IF NOT EXISTS 'PROCESSING';
ALTER TYPE "NotificationDeliveryStatus" ADD VALUE IF NOT EXISTS 'ACCEPTED_BY_PROVIDER';

ALTER TYPE "NotificationAuditEventType" ADD VALUE IF NOT EXISTS 'NOTIFICATION_ACCEPTED_BY_PROVIDER';
ALTER TYPE "NotificationAuditEventType" ADD VALUE IF NOT EXISTS 'NOTIFICATION_SENT';

ALTER TABLE "notifications"
  ALTER COLUMN "provider_name" SET DEFAULT 'UNCONFIGURED',
  ADD COLUMN IF NOT EXISTS "idempotency_key" VARCHAR(160),
  ADD COLUMN IF NOT EXISTS "is_mock_delivery" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "delivery_receipt_status" VARCHAR(40),
  ADD COLUMN IF NOT EXISTS "last_callback_at" TIMESTAMPTZ(6);

CREATE UNIQUE INDEX IF NOT EXISTS "notifications_idempotency_key_key"
  ON "notifications"("idempotency_key");
