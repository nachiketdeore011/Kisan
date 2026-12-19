-- CreateEnum
CREATE TYPE "PaymentWebhookEventStatus" AS ENUM ('RECEIVED', 'VERIFIED', 'PROCESSING', 'PROCESSED', 'FAILED', 'REJECTED');

-- CreateTable
CREATE TABLE "payment_webhook_events" (
    "id" UUID NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "provider_event_id" VARCHAR(128) NOT NULL,
    "event_type" VARCHAR(80) NOT NULL,
    "payment_id" UUID,
    "payment_attempt_id" UUID,
    "processing_status" "PaymentWebhookEventStatus" NOT NULL DEFAULT 'RECEIVED',
    "payload_hash" VARCHAR(64) NOT NULL,
    "sanitized_event_data" JSONB,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 5,
    "next_retry_at" TIMESTAMPTZ(6),
    "locked_at" TIMESTAMPTZ(6),
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verified_at" TIMESTAMPTZ(6),
    "processed_at" TIMESTAMPTZ(6),
    "error_code" VARCHAR(80),
    "safe_error_message" VARCHAR(300),
    "last_manual_retry_by" UUID,
    "last_manual_retry_reason" VARCHAR(500),
    "last_manual_retry_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_webhook_events_processing_status_next_retry_at_rece_idx" ON "payment_webhook_events"("processing_status", "next_retry_at", "received_at");

-- CreateIndex
CREATE INDEX "payment_webhook_events_payment_id_idx" ON "payment_webhook_events"("payment_id");

-- CreateIndex
CREATE INDEX "payment_webhook_events_payment_attempt_id_idx" ON "payment_webhook_events"("payment_attempt_id");

-- CreateIndex
CREATE INDEX "payment_webhook_events_received_at_idx" ON "payment_webhook_events"("received_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_events_provider_provider_event_id_key" ON "payment_webhook_events"("provider", "provider_event_id");

-- AddForeignKey
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_payment_attempt_id_fkey" FOREIGN KEY ("payment_attempt_id") REFERENCES "payment_attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_last_manual_retry_by_fkey" FOREIGN KEY ("last_manual_retry_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- CheckConstraints
ALTER TABLE "payment_webhook_events"
  ADD CONSTRAINT "chk_payment_webhook_events_retry_bounds" CHECK ("retry_count" >= 0 AND "max_retries" > 0),
  ADD CONSTRAINT "chk_payment_webhook_events_provider_event_id_nonempty" CHECK (char_length(trim("provider_event_id")) > 0),
  ADD CONSTRAINT "chk_payment_webhook_events_event_type_nonempty" CHECK (char_length(trim("event_type")) > 0),
  ADD CONSTRAINT "chk_payment_webhook_events_payload_hash_sha256" CHECK (char_length("payload_hash") = 64);
