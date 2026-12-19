-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'PROCESSING', 'PROCESSED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RefundAttemptStatus" AS ENUM ('INITIATED', 'PENDING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "reserved_refund_paise" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "refunds" (
    "id" UUID NOT NULL,
    "refund_reference" VARCHAR(64) NOT NULL,
    "idempotency_key" VARCHAR(128) NOT NULL,
    "order_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "amount_paise" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "status" "RefundStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "reason" VARCHAR(500) NOT NULL,
    "internal_note" VARCHAR(500),
    "created_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approval_reason" VARCHAR(500),
    "approved_at" TIMESTAMPTZ(6),
    "rejected_by_user_id" UUID,
    "rejection_reason" VARCHAR(500),
    "rejected_at" TIMESTAMPTZ(6),
    "provider_refund_ref" VARCHAR(128),
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 5,
    "next_retry_at" TIMESTAMPTZ(6),
    "locked_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "error_code" VARCHAR(80),
    "safe_failure_message" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refund_attempts" (
    "id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "provider_refund_ref" VARCHAR(128),
    "attempt_status" "RefundAttemptStatus" NOT NULL DEFAULT 'INITIATED',
    "requested_amount_paise" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "error_code" VARCHAR(80),
    "safe_failure_message" VARCHAR(300),
    "safe_metadata" JSONB,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "refund_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refund_status_history" (
    "id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "previous_status" "RefundStatus",
    "new_status" "RefundStatus" NOT NULL,
    "change_source" "PaymentStatusChangeSource" NOT NULL,
    "actor_user_id" UUID,
    "reason" TEXT,
    "reference_identifier" VARCHAR(128),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refund_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "refunds_refund_reference_key" ON "refunds"("refund_reference");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_idempotency_key_key" ON "refunds"("idempotency_key");

-- CreateIndex
CREATE INDEX "refunds_order_id_created_at_idx" ON "refunds"("order_id", "created_at");

-- CreateIndex
CREATE INDEX "refunds_payment_id_created_at_idx" ON "refunds"("payment_id", "created_at");

-- CreateIndex
CREATE INDEX "refunds_status_next_retry_at_created_at_idx" ON "refunds"("status", "next_retry_at", "created_at");

-- CreateIndex
CREATE INDEX "refunds_created_at_idx" ON "refunds"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_provider_provider_refund_ref_key" ON "refunds"("provider", "provider_refund_ref");

-- CreateIndex
CREATE INDEX "refund_attempts_attempt_status_idx" ON "refund_attempts"("attempt_status");

-- CreateIndex
CREATE INDEX "refund_attempts_refund_id_attempt_number_idx" ON "refund_attempts"("refund_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "refund_attempts_refund_id_attempt_number_key" ON "refund_attempts"("refund_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "refund_attempts_provider_provider_refund_ref_key" ON "refund_attempts"("provider", "provider_refund_ref");

-- CreateIndex
CREATE INDEX "refund_status_history_refund_id_recorded_at_idx" ON "refund_status_history"("refund_id", "recorded_at");

-- CreateIndex
CREATE INDEX "refund_status_history_recorded_at_idx" ON "refund_status_history"("recorded_at");

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_rejected_by_user_id_fkey" FOREIGN KEY ("rejected_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_attempts" ADD CONSTRAINT "refund_attempts_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_status_history" ADD CONSTRAINT "refund_status_history_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_status_history" ADD CONSTRAINT "refund_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- CheckConstraints
ALTER TABLE "payments"
  ADD CONSTRAINT "chk_payments_reserved_refund_bounds"
  CHECK ("reserved_refund_paise" >= 0 AND "refunded_amount_paise" + "reserved_refund_paise" <= "captured_amount_paise");

ALTER TABLE "refunds"
  ADD CONSTRAINT "chk_refunds_amount_positive" CHECK ("amount_paise" > 0),
  ADD CONSTRAINT "chk_refunds_retry_bounds" CHECK ("retry_count" >= 0 AND "max_retries" > 0),
  ADD CONSTRAINT "chk_refunds_reason_nonempty" CHECK (char_length(trim("reason")) > 0),
  ADD CONSTRAINT "chk_refunds_reference_nonempty" CHECK (char_length(trim("refund_reference")) > 0);

ALTER TABLE "refund_attempts"
  ADD CONSTRAINT "chk_refund_attempts_number_positive" CHECK ("attempt_number" > 0),
  ADD CONSTRAINT "chk_refund_attempts_amount_positive" CHECK ("requested_amount_paise" > 0);

-- Immutable Audit Trigger on refund_status_history
CREATE OR REPLACE FUNCTION fn_refund_status_history_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'refund_status_history rows are immutable and cannot be updated';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_refund_status_history_immutable
BEFORE UPDATE ON "refund_status_history"
FOR EACH ROW
EXECUTE FUNCTION fn_refund_status_history_immutable();
