-- CreateEnum
CREATE TYPE "PaymentProvider" AS ENUM ('RAZORPAY', 'CASHFREE', 'MOCK');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('UPI', 'CREDIT_CARD', 'DEBIT_CARD', 'NET_BANKING', 'OTHER_SUPPORTED_ONLINE_METHOD');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('CREATED', 'PENDING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'CANCELLED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('INITIATED', 'PENDING', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "PaymentStatusChangeSource" AS ENUM ('BACKEND', 'PAYMENT_GATEWAY', 'WEBHOOK', 'ADMINISTRATOR', 'SYSTEM');

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "payment_reference" VARCHAR(64) NOT NULL,
    "idempotency_key" VARCHAR(128),
    "order_id" UUID NOT NULL,
    "customer_id" UUID,
    "provider" "PaymentProvider" NOT NULL,
    "payment_method" "PaymentMethod",
    "status" "PaymentStatus" NOT NULL DEFAULT 'CREATED',
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "expected_amount_paise" INTEGER NOT NULL,
    "captured_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "refunded_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "gateway_payment_ref" VARCHAR(128),
    "gateway_order_ref" VARCHAR(128),
    "failure_code" VARCHAR(80),
    "safe_failure_message" VARCHAR(300),
    "safe_metadata" JSONB,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_attempts" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "provider" "PaymentProvider" NOT NULL,
    "provider_order_ref" VARCHAR(128),
    "provider_payment_ref" VARCHAR(128),
    "attempt_status" "PaymentAttemptStatus" NOT NULL DEFAULT 'INITIATED',
    "requested_amount_paise" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "failure_code" VARCHAR(80),
    "safe_failure_message" VARCHAR(300),
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_status_history" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "previous_status" "PaymentStatus",
    "new_status" "PaymentStatus" NOT NULL,
    "change_source" "PaymentStatusChangeSource" NOT NULL,
    "reason" TEXT,
    "reference_identifier" VARCHAR(128),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_payment_reference_key" ON "payments"("payment_reference");

-- CreateIndex
CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "payments"("idempotency_key");

-- CreateIndex
CREATE INDEX "payments_order_id_idx" ON "payments"("order_id");

-- CreateIndex
CREATE INDEX "payments_customer_id_idx" ON "payments"("customer_id");

-- CreateIndex
CREATE INDEX "payments_status_idx" ON "payments"("status");

-- CreateIndex
CREATE INDEX "payments_gateway_payment_ref_idx" ON "payments"("gateway_payment_ref");

-- CreateIndex
CREATE INDEX "payments_gateway_order_ref_idx" ON "payments"("gateway_order_ref");

-- CreateIndex
CREATE INDEX "payments_provider_idx" ON "payments"("provider");

-- CreateIndex
CREATE INDEX "payments_created_at_idx" ON "payments"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_gateway_payment_ref_key" ON "payments"("provider", "gateway_payment_ref");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_gateway_order_ref_key" ON "payments"("provider", "gateway_order_ref");

-- CreateIndex
CREATE INDEX "payment_attempts_attempt_status_idx" ON "payment_attempts"("attempt_status");

-- CreateIndex
CREATE INDEX "payment_attempts_payment_id_attempt_number_idx" ON "payment_attempts"("payment_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_payment_id_attempt_number_key" ON "payment_attempts"("payment_id", "attempt_number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_provider_provider_payment_ref_key" ON "payment_attempts"("provider", "provider_payment_ref");

-- CreateIndex
CREATE INDEX "payment_status_history_payment_id_recorded_at_idx" ON "payment_status_history"("payment_id", "recorded_at");

-- CreateIndex
CREATE INDEX "payment_status_history_recorded_at_idx" ON "payment_status_history"("recorded_at");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_status_history" ADD CONSTRAINT "payment_status_history_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Currency and integer-paise financial invariants
ALTER TABLE "payments"
  ADD CONSTRAINT "chk_payments_currency_inr"
  CHECK ("currency" = 'INR');

ALTER TABLE "payments"
  ADD CONSTRAINT "chk_payments_amounts_valid"
  CHECK (
    "expected_amount_paise" > 0
    AND "captured_amount_paise" >= 0
    AND "refunded_amount_paise" >= 0
    AND "captured_amount_paise" <= "expected_amount_paise"
    AND "refunded_amount_paise" <= "captured_amount_paise"
  );

-- Prevent duplicate active, authorized, captured, or refunded payments for the same order
CREATE UNIQUE INDEX "uq_payments_single_inflight_or_captured_per_order"
  ON "payments"("order_id")
  WHERE "status" IN ('CREATED', 'PENDING', 'AUTHORIZED', 'CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED');

-- Payment lifecycle state transition enforcement
CREATE OR REPLACE FUNCTION "validate_payment_status_transition"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."status" = OLD."status" THEN
    RETURN NEW;
  END IF;

  IF (
    (OLD."status" = 'CREATED' AND NEW."status" IN ('PENDING', 'FAILED', 'CANCELLED', 'EXPIRED'))
    OR (OLD."status" = 'PENDING' AND NEW."status" IN ('AUTHORIZED', 'CAPTURED', 'FAILED', 'CANCELLED', 'EXPIRED'))
    OR (OLD."status" = 'AUTHORIZED' AND NEW."status" IN ('CAPTURED', 'FAILED', 'CANCELLED', 'EXPIRED'))
    OR (OLD."status" = 'CAPTURED' AND NEW."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED'))
    OR (OLD."status" = 'PARTIALLY_REFUNDED' AND NEW."status" IN ('PARTIALLY_REFUNDED', 'REFUNDED'))
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Invalid payment status transition from % to %.', OLD."status", NEW."status";
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_payments_validate_transition"
BEFORE UPDATE OF "status" ON "payments"
FOR EACH ROW
EXECUTE FUNCTION "validate_payment_status_transition"();

-- Payment attempt constraints and concurrency guard
ALTER TABLE "payment_attempts"
  ADD CONSTRAINT "chk_payment_attempts_number_positive"
  CHECK ("attempt_number" > 0);

ALTER TABLE "payment_attempts"
  ADD CONSTRAINT "chk_payment_attempts_amount_positive"
  CHECK ("requested_amount_paise" > 0);

ALTER TABLE "payment_attempts"
  ADD CONSTRAINT "chk_payment_attempts_currency_inr"
  CHECK ("currency" = 'INR');

CREATE UNIQUE INDEX "uq_payment_attempts_single_captured_per_payment"
  ON "payment_attempts"("payment_id")
  WHERE "attempt_status" = 'CAPTURED';

-- Payment status history transition check and immutability
ALTER TABLE "payment_status_history"
  ADD CONSTRAINT "chk_payment_status_history_transition"
  CHECK ("previous_status" IS NULL OR "previous_status" <> "new_status");

CREATE TRIGGER "trg_payment_status_history_immutable"
BEFORE UPDATE ON "payment_status_history"
FOR EACH ROW
EXECUTE FUNCTION "prevent_historical_order_record_update"();
