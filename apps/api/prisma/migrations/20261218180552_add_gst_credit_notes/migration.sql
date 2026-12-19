-- CreateEnum
CREATE TYPE "CreditNoteType" AS ENUM ('GST', 'COMMERCIAL');

-- CreateEnum
CREATE TYPE "CreditNoteStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'ISSUED', 'VOIDED');

-- CreateEnum
CREATE TYPE "CreditNoteDocumentStatus" AS ENUM ('PENDING', 'GENERATED', 'FAILED');

-- CreateEnum
CREATE TYPE "CreditNoteAuditEventType" AS ENUM ('ELIGIBILITY_EVALUATED', 'CREDIT_NOTE_PREPARED', 'CREDIT_NOTE_APPROVED', 'CREDIT_NOTE_REJECTED', 'CREDIT_NOTE_ISSUED', 'CREDIT_NOTE_VOIDED', 'DOCUMENT_GENERATED', 'DOCUMENT_GENERATION_FAILED', 'DOCUMENT_REGENERATION_REQUESTED', 'DOCUMENT_DOWNLOADED');

-- AlterTable
ALTER TABLE "company_tax_profiles" ADD COLUMN     "auto_issue_credit_notes_on_approved" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "credit_note_series" VARCHAR(16) NOT NULL DEFAULT 'CN';

-- CreateTable
CREATE TABLE "credit_note_number_sequences" (
    "id" UUID NOT NULL,
    "financial_year" VARCHAR(16) NOT NULL,
    "credit_note_series" VARCHAR(16) NOT NULL,
    "last_allocated_sequence" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "credit_note_number_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_notes" (
    "id" UUID NOT NULL,
    "credit_note_number" VARCHAR(40),
    "invoice_id" UUID NOT NULL,
    "refund_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "company_tax_profile_id" UUID NOT NULL,
    "credit_note_type" "CreditNoteType" NOT NULL,
    "status" "CreditNoteStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "financial_year" VARCHAR(16),
    "credit_note_series" VARCHAR(16),
    "sequence_number" INTEGER,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "reason" VARCHAR(500) NOT NULL,
    "supply_type" "TaxSupplyType" NOT NULL,
    "place_of_supply_state_name" VARCHAR(100) NOT NULL,
    "place_of_supply_state_code" VARCHAR(2) NOT NULL,
    "seller_legal_name" VARCHAR(200) NOT NULL,
    "seller_gstin" VARCHAR(15) NOT NULL,
    "seller_address_snapshot" JSONB NOT NULL,
    "seller_state_name" VARCHAR(100) NOT NULL,
    "seller_state_code" VARCHAR(2) NOT NULL,
    "seller_contact_snapshot" JSONB,
    "buyer_name" VARCHAR(200) NOT NULL,
    "buyer_gstin" VARCHAR(15),
    "buyer_gstin_verified" BOOLEAN NOT NULL DEFAULT false,
    "buyer_billing_address_snapshot" JSONB NOT NULL,
    "original_invoice_number" VARCHAR(40) NOT NULL,
    "original_invoice_issued_at" TIMESTAMPTZ(6) NOT NULL,
    "original_taxable_value_paise" INTEGER NOT NULL,
    "credited_taxable_value_paise" INTEGER NOT NULL,
    "cgst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "sgst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "igst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "total_tax_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_taxable_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_cgst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_sgst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_igst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "other_adjustments_paise" INTEGER NOT NULL DEFAULT 0,
    "rounding_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "total_credit_note_amount_paise" INTEGER NOT NULL,
    "tax_configuration_snapshot" JSONB NOT NULL,
    "requested_by_user_id" UUID,
    "approved_by_user_id" UUID,
    "approval_reason" VARCHAR(500),
    "approved_at" TIMESTAMPTZ(6),
    "rejected_by_user_id" UUID,
    "rejection_reason" VARCHAR(500),
    "rejected_at" TIMESTAMPTZ(6),
    "issued_by_user_id" UUID,
    "issued_at" TIMESTAMPTZ(6),
    "voided_by_user_id" UUID,
    "void_reason" VARCHAR(500),
    "voided_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note_lines" (
    "id" UUID NOT NULL,
    "credit_note_id" UUID NOT NULL,
    "invoice_line_id" UUID,
    "line_number" INTEGER NOT NULL,
    "is_delivery_adjustment" BOOLEAN NOT NULL DEFAULT false,
    "product_name_snapshot" VARCHAR(200) NOT NULL,
    "sku_snapshot" VARCHAR(64) NOT NULL,
    "hsn_sac_snapshot" VARCHAR(16) NOT NULL,
    "original_quantity" INTEGER NOT NULL,
    "credited_quantity" INTEGER,
    "original_taxable_value_paise" INTEGER NOT NULL,
    "credited_taxable_value_paise" INTEGER NOT NULL,
    "original_gst_rate_bps" INTEGER NOT NULL,
    "cgst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "sgst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "igst_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "total_tax_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "final_credited_line_amount_paise" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_note_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note_status_history" (
    "id" UUID NOT NULL,
    "credit_note_id" UUID NOT NULL,
    "previous_status" "CreditNoteStatus",
    "new_status" "CreditNoteStatus" NOT NULL,
    "change_source" "PaymentStatusChangeSource" NOT NULL,
    "actor_user_id" UUID,
    "reason" TEXT,
    "reference_identifier" VARCHAR(128),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_note_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note_documents" (
    "id" UUID NOT NULL,
    "credit_note_id" UUID NOT NULL,
    "document_format" "InvoiceDocumentFormat" NOT NULL DEFAULT 'PDF',
    "bucket_name" VARCHAR(120) NOT NULL,
    "storage_object_key" VARCHAR(512) NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL DEFAULT 'application/pdf',
    "file_size_bytes" INTEGER,
    "sha256_checksum" VARCHAR(64),
    "generation_status" "CreditNoteDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 5,
    "locked_at" TIMESTAMPTZ(6),
    "next_retry_at" TIMESTAMPTZ(6),
    "generated_at" TIMESTAMPTZ(6),
    "safe_error_code" VARCHAR(80),
    "safe_error_message" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "credit_note_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_note_audit_events" (
    "id" UUID NOT NULL,
    "credit_note_id" UUID,
    "invoice_id" UUID,
    "refund_id" UUID,
    "order_id" UUID,
    "event_type" "CreditNoteAuditEventType" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "correlation_id" VARCHAR(128),
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_note_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "credit_note_number_sequences_financial_year_credit_note_ser_key" ON "credit_note_number_sequences"("financial_year", "credit_note_series");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_credit_note_number_key" ON "credit_notes"("credit_note_number");

-- CreateIndex
CREATE INDEX "credit_notes_invoice_id_status_idx" ON "credit_notes"("invoice_id", "status");

-- CreateIndex
CREATE INDEX "credit_notes_refund_id_status_idx" ON "credit_notes"("refund_id", "status");

-- CreateIndex
CREATE INDEX "credit_notes_order_id_status_idx" ON "credit_notes"("order_id", "status");

-- CreateIndex
CREATE INDEX "credit_notes_status_created_at_idx" ON "credit_notes"("status", "created_at");

-- CreateIndex
CREATE INDEX "credit_notes_issued_at_idx" ON "credit_notes"("issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "credit_notes_financial_year_credit_note_series_sequence_num_key" ON "credit_notes"("financial_year", "credit_note_series", "sequence_number");

-- CreateIndex
CREATE INDEX "credit_note_lines_credit_note_id_idx" ON "credit_note_lines"("credit_note_id");

-- CreateIndex
CREATE INDEX "credit_note_lines_invoice_line_id_idx" ON "credit_note_lines"("invoice_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_note_lines_credit_note_id_line_number_key" ON "credit_note_lines"("credit_note_id", "line_number");

-- CreateIndex
CREATE INDEX "credit_note_status_history_credit_note_id_recorded_at_idx" ON "credit_note_status_history"("credit_note_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "credit_note_documents_credit_note_id_key" ON "credit_note_documents"("credit_note_id");

-- CreateIndex
CREATE UNIQUE INDEX "credit_note_documents_storage_object_key_key" ON "credit_note_documents"("storage_object_key");

-- CreateIndex
CREATE INDEX "credit_note_documents_generation_status_next_retry_at_creat_idx" ON "credit_note_documents"("generation_status", "next_retry_at", "created_at");

-- CreateIndex
CREATE INDEX "credit_note_audit_events_credit_note_id_recorded_at_idx" ON "credit_note_audit_events"("credit_note_id", "recorded_at");

-- CreateIndex
CREATE INDEX "credit_note_audit_events_refund_id_recorded_at_idx" ON "credit_note_audit_events"("refund_id", "recorded_at");

-- CreateIndex
CREATE INDEX "credit_note_audit_events_invoice_id_recorded_at_idx" ON "credit_note_audit_events"("invoice_id", "recorded_at");

-- CreateIndex
CREATE INDEX "credit_note_audit_events_order_id_recorded_at_idx" ON "credit_note_audit_events"("order_id", "recorded_at");

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_company_tax_profile_id_fkey" FOREIGN KEY ("company_tax_profile_id") REFERENCES "company_tax_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_rejected_by_user_id_fkey" FOREIGN KEY ("rejected_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_issued_by_user_id_fkey" FOREIGN KEY ("issued_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_voided_by_user_id_fkey" FOREIGN KEY ("voided_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_lines" ADD CONSTRAINT "credit_note_lines_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_lines" ADD CONSTRAINT "credit_note_lines_invoice_line_id_fkey" FOREIGN KEY ("invoice_line_id") REFERENCES "invoice_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_status_history" ADD CONSTRAINT "credit_note_status_history_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_status_history" ADD CONSTRAINT "credit_note_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_documents" ADD CONSTRAINT "credit_note_documents_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_audit_events" ADD CONSTRAINT "credit_note_audit_events_credit_note_id_fkey" FOREIGN KEY ("credit_note_id") REFERENCES "credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_audit_events" ADD CONSTRAINT "credit_note_audit_events_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_audit_events" ADD CONSTRAINT "credit_note_audit_events_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_audit_events" ADD CONSTRAINT "credit_note_audit_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_note_audit_events" ADD CONSTRAINT "credit_note_audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Check Constraints
ALTER TABLE "company_tax_profiles"
  ADD CONSTRAINT "chk_company_tax_profiles_credit_note_series"
  CHECK (char_length(trim("credit_note_series")) >= 1);

ALTER TABLE "credit_note_number_sequences"
  ADD CONSTRAINT "chk_credit_note_number_sequences_non_negative"
  CHECK ("last_allocated_sequence" >= 0);

ALTER TABLE "credit_notes"
  ADD CONSTRAINT "chk_credit_notes_currency_and_amounts"
  CHECK (
    "currency" = 'INR'
    AND "original_taxable_value_paise" >= 0
    AND "credited_taxable_value_paise" >= 0
    AND "cgst_adjustment_paise" >= 0
    AND "sgst_adjustment_paise" >= 0
    AND "igst_adjustment_paise" >= 0
    AND "total_tax_adjustment_paise" = ("cgst_adjustment_paise" + "sgst_adjustment_paise" + "igst_adjustment_paise")
    AND (
      ("supply_type" = 'INTRA_STATE' AND "igst_adjustment_paise" = 0)
      OR ("supply_type" = 'INTER_STATE' AND "cgst_adjustment_paise" = 0 AND "sgst_adjustment_paise" = 0)
    )
    AND "delivery_adjustment_paise" >= 0
    AND "delivery_taxable_adjustment_paise" >= 0
    AND "delivery_cgst_adjustment_paise" >= 0
    AND "delivery_sgst_adjustment_paise" >= 0
    AND "delivery_igst_adjustment_paise" >= 0
    AND "other_adjustments_paise" >= 0
    AND "total_credit_note_amount_paise" > 0
    AND "seller_state_code" ~ '^[0-9]{2}$'
    AND "place_of_supply_state_code" ~ '^[0-9]{2}$'
    AND (
      "status" <> 'ISSUED'
      OR (
        "credit_note_number" IS NOT NULL
        AND "issued_at" IS NOT NULL
        AND "financial_year" IS NOT NULL
        AND "credit_note_series" IS NOT NULL
        AND "sequence_number" > 0
      )
    )
  );

ALTER TABLE "credit_note_lines"
  ADD CONSTRAINT "chk_credit_note_lines_amounts"
  CHECK (
    "line_number" > 0
    AND "original_quantity" > 0
    AND ("credited_quantity" IS NULL OR ("credited_quantity" > 0 AND "credited_quantity" <= "original_quantity"))
    AND "original_taxable_value_paise" >= 0
    AND "credited_taxable_value_paise" >= 0
    AND "original_gst_rate_bps" >= 0
    AND "original_gst_rate_bps" <= 10000
    AND "cgst_adjustment_paise" >= 0
    AND "sgst_adjustment_paise" >= 0
    AND "igst_adjustment_paise" >= 0
    AND "total_tax_adjustment_paise" = ("cgst_adjustment_paise" + "sgst_adjustment_paise" + "igst_adjustment_paise")
    AND "final_credited_line_amount_paise" > 0
    AND "final_credited_line_amount_paise" = ("credited_taxable_value_paise" + "total_tax_adjustment_paise")
  );

ALTER TABLE "credit_note_documents"
  ADD CONSTRAINT "chk_credit_note_documents_valid"
  CHECK (
    "attempt_count" >= 0
    AND "max_retries" > 0
    AND ("file_size_bytes" IS NULL OR "file_size_bytes" > 0)
    AND ("sha256_checksum" IS NULL OR "sha256_checksum" ~ '^[0-9a-f]{64}$')
  );

-- Immutability Triggers
CREATE OR REPLACE FUNCTION "fn_credit_notes_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Credit notes are immutable financial records and cannot be deleted.';
  END IF;

  IF OLD."status" IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED') THEN
    RETURN NEW;
  END IF;

  IF OLD."status" = 'ISSUED'
     AND NEW."status" = 'VOIDED'
     AND NEW."credit_note_number" = OLD."credit_note_number"
     AND NEW."invoice_id" = OLD."invoice_id"
     AND NEW."refund_id" = OLD."refund_id"
     AND NEW."order_id" = OLD."order_id"
     AND NEW."company_tax_profile_id" = OLD."company_tax_profile_id"
     AND NEW."credit_note_type" = OLD."credit_note_type"
     AND NEW."financial_year" = OLD."financial_year"
     AND NEW."credit_note_series" = OLD."credit_note_series"
     AND NEW."sequence_number" = OLD."sequence_number"
     AND NEW."original_taxable_value_paise" = OLD."original_taxable_value_paise"
     AND NEW."credited_taxable_value_paise" = OLD."credited_taxable_value_paise"
     AND NEW."cgst_adjustment_paise" = OLD."cgst_adjustment_paise"
     AND NEW."sgst_adjustment_paise" = OLD."sgst_adjustment_paise"
     AND NEW."igst_adjustment_paise" = OLD."igst_adjustment_paise"
     AND NEW."total_tax_adjustment_paise" = OLD."total_tax_adjustment_paise"
     AND NEW."total_credit_note_amount_paise" = OLD."total_credit_note_amount_paise"
     AND NEW."seller_gstin" = OLD."seller_gstin"
     AND NEW."buyer_name" = OLD."buyer_name"
     AND NEW."issued_at" = OLD."issued_at" THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Issued or finalized credit note financial fields and snapshots are immutable and cannot be modified.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_credit_notes_immutable"
BEFORE UPDATE OR DELETE ON "credit_notes"
FOR EACH ROW
EXECUTE FUNCTION "fn_credit_notes_immutable"();

CREATE OR REPLACE FUNCTION "fn_credit_note_child_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Historical credit note records in table % are immutable and cannot be modified or deleted.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_credit_note_lines_immutable"
BEFORE UPDATE OR DELETE ON "credit_note_lines"
FOR EACH ROW
EXECUTE FUNCTION "fn_credit_note_child_immutable"();

CREATE TRIGGER "trg_credit_note_status_history_immutable"
BEFORE UPDATE OR DELETE ON "credit_note_status_history"
FOR EACH ROW
EXECUTE FUNCTION "fn_credit_note_child_immutable"();

CREATE TRIGGER "trg_credit_note_audit_events_immutable"
BEFORE UPDATE OR DELETE ON "credit_note_audit_events"
FOR EACH ROW
EXECUTE FUNCTION "fn_credit_note_child_immutable"();

CREATE OR REPLACE FUNCTION "fn_credit_note_documents_immutable_generated"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Credit note documents cannot be deleted.';
  END IF;

  IF OLD."generation_status" = 'GENERATED' THEN
    IF NEW."storage_object_key" <> OLD."storage_object_key"
       OR NEW."bucket_name" <> OLD."bucket_name"
       OR NEW."sha256_checksum" IS DISTINCT FROM OLD."sha256_checksum"
       OR NEW."file_size_bytes" IS DISTINCT FROM OLD."file_size_bytes"
       OR NEW."mime_type" <> OLD."mime_type" THEN
      RAISE EXCEPTION 'Generated credit note document metadata and checksum cannot be overwritten.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_credit_note_documents_protect_generated"
BEFORE UPDATE OR DELETE ON "credit_note_documents"
FOR EACH ROW
EXECUTE FUNCTION "fn_credit_note_documents_immutable_generated"();
