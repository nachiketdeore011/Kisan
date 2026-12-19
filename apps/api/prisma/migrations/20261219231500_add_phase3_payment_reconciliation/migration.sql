-- Phase 3: Additive payment & refund reconciliation tracking table.
CREATE TYPE "PaymentReconciliationStatus" AS ENUM (
  'MATCHED',
  'AMOUNT_MISMATCH',
  'CURRENCY_MISMATCH',
  'STATUS_MISMATCH',
  'MISSING_PROVIDER_RECORD',
  'DELAYED_REFUND',
  'DUPLICATE_PROVIDER_REF',
  'PROVIDER_ERROR'
);

CREATE TYPE "PaymentReconciliationReviewStatus" AS ENUM (
  'NOT_REQUIRED',
  'PENDING_REVIEW',
  'ACKNOWLEDGED',
  'RESOLVED'
);

CREATE TABLE "payment_reconciliation_records" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "payment_id" UUID,
  "refund_id" UUID,
  "order_id" UUID,
  "provider" "PaymentProvider" NOT NULL,
  "provider_order_ref" VARCHAR(128),
  "provider_transaction_ref" VARCHAR(128),
  "provider_refund_ref" VARCHAR(128),
  "record_type" VARCHAR(24) NOT NULL,
  "internal_status" VARCHAR(40) NOT NULL,
  "provider_status" VARCHAR(40),
  "internal_amount_paise" INTEGER NOT NULL,
  "provider_amount_paise" INTEGER,
  "internal_currency" VARCHAR(8) NOT NULL DEFAULT 'INR',
  "provider_currency" VARCHAR(8),
  "discrepancy_status" "PaymentReconciliationStatus" NOT NULL,
  "review_status" "PaymentReconciliationReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "discrepancy_note" VARCHAR(500),
  "reviewed_by_user_id" UUID,
  "review_note" VARCHAR(500),
  "reviewed_at" TIMESTAMPTZ(6),
  "checked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_reconciliation_records_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "payment_reconciliation_records_provider_discrepancy_status_checked_at_idx"
  ON "payment_reconciliation_records"("provider", "discrepancy_status", "checked_at");
CREATE INDEX "payment_reconciliation_records_payment_id_checked_at_idx"
  ON "payment_reconciliation_records"("payment_id", "checked_at");
CREATE INDEX "payment_reconciliation_records_refund_id_checked_at_idx"
  ON "payment_reconciliation_records"("refund_id", "checked_at");
CREATE INDEX "payment_reconciliation_records_review_status_checked_at_idx"
  ON "payment_reconciliation_records"("review_status", "checked_at");
