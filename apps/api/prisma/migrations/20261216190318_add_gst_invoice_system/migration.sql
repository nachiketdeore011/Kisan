-- CreateEnum
CREATE TYPE "InvoiceType" AS ENUM ('B2C', 'B2B');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'VOIDED');

-- CreateEnum
CREATE TYPE "InvoiceDocumentFormat" AS ENUM ('PDF');

-- CreateEnum
CREATE TYPE "InvoiceDocumentStatus" AS ENUM ('PENDING', 'GENERATED', 'FAILED');

-- CreateEnum
CREATE TYPE "TaxSupplyType" AS ENUM ('INTRA_STATE', 'INTER_STATE');

-- CreateEnum
CREATE TYPE "InvoiceRoundingPolicy" AS ENUM ('NONE', 'NEAREST_RUPEE');

-- CreateEnum
CREATE TYPE "DiscountAllocationPolicy" AS ENUM ('EXISTING_ORDER_ALLOCATION', 'PROPORTIONAL_VALUE');

-- CreateEnum
CREATE TYPE "DeliveryTaxPolicy" AS ENUM ('NO_TAX', 'CONFIGURED_RATE', 'MAX_LINE_RATE', 'HIGHEST_LINE_VALUE_RATE');

-- CreateEnum
CREATE TYPE "InvoiceAuditEventType" AS ENUM ('INVOICE_CREATED', 'INVOICE_ISSUED', 'MANUAL_INVOICE_ISSUED', 'DOCUMENT_GENERATED', 'DOCUMENT_GENERATION_FAILED', 'DOCUMENT_REGENERATION_REQUESTED', 'DOCUMENT_DOWNLOADED', 'INVOICE_VOIDED', 'ISSUANCE_BLOCKED_FOR_REVIEW');

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "original_invoice_id" UUID;

-- CreateTable
CREATE TABLE "company_tax_profiles" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "legal_business_name" VARCHAR(200) NOT NULL,
    "trade_name" VARCHAR(200),
    "gstin" VARCHAR(15) NOT NULL,
    "registered_address_line_1" VARCHAR(255) NOT NULL,
    "registered_address_line_2" VARCHAR(255),
    "city" VARCHAR(100) NOT NULL,
    "state_name" VARCHAR(100) NOT NULL,
    "state_code" VARCHAR(2) NOT NULL,
    "pin_code" VARCHAR(10) NOT NULL,
    "country" VARCHAR(2) NOT NULL DEFAULT 'IN',
    "contact_phone" VARCHAR(20),
    "contact_email" VARCHAR(255),
    "logo_storage_key" VARCHAR(512),
    "invoice_series" VARCHAR(16) NOT NULL DEFAULT 'INV',
    "financial_year_start_month" INTEGER NOT NULL DEFAULT 4,
    "delivery_trigger_status" "OrderStatus" NOT NULL DEFAULT 'DISPATCHED',
    "pickup_trigger_status" "OrderStatus" NOT NULL DEFAULT 'READY_FOR_PICKUP',
    "discount_allocation_policy" "DiscountAllocationPolicy" NOT NULL DEFAULT 'EXISTING_ORDER_ALLOCATION',
    "rounding_policy" "InvoiceRoundingPolicy" NOT NULL DEFAULT 'NONE',
    "delivery_charge_tax_policy" "DeliveryTaxPolicy" NOT NULL DEFAULT 'NO_TAX',
    "delivery_charge_hsn_sac_code" VARCHAR(16),
    "delivery_charge_gst_rate_bps" INTEGER,
    "invoice_terms" TEXT,
    "ca_reviewer_reference" VARCHAR(120),
    "ca_reviewed_at" TIMESTAMPTZ(6),
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "created_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "company_tax_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_tax_classifications" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "product_variant_id" UUID,
    "hsn_sac_code" VARCHAR(16) NOT NULL,
    "tax_rate_bps" INTEGER NOT NULL,
    "is_tax_exempt" BOOLEAN NOT NULL DEFAULT false,
    "tax_category_label" VARCHAR(100),
    "verified_by_ca_reference" VARCHAR(120),
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "configured_by_user_id" UUID NOT NULL,
    "approved_by_user_id" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_tax_classifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_number_sequences" (
    "id" UUID NOT NULL,
    "financial_year" VARCHAR(16) NOT NULL,
    "invoice_series" VARCHAR(16) NOT NULL,
    "last_allocated_sequence" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "invoice_number_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "invoice_number" VARCHAR(40) NOT NULL,
    "order_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "company_tax_profile_id" UUID NOT NULL,
    "invoice_type" "InvoiceType" NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "financial_year" VARCHAR(16) NOT NULL,
    "invoice_series" VARCHAR(16) NOT NULL,
    "sequence_number" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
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
    "buyer_business_profile_id" UUID,
    "buyer_billing_address_snapshot" JSONB NOT NULL,
    "buyer_shipping_address_snapshot" JSONB,
    "buyer_contact_snapshot" JSONB,
    "total_item_value_paise" INTEGER NOT NULL,
    "discount_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "taxable_value_paise" INTEGER NOT NULL,
    "cgst_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "sgst_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "igst_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "total_tax_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_charge_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_taxable_value_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_tax_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "delivery_cgst_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_sgst_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_igst_paise" INTEGER NOT NULL DEFAULT 0,
    "packaging_fee_paise" INTEGER NOT NULL DEFAULT 0,
    "rounding_adjustment_paise" INTEGER NOT NULL DEFAULT 0,
    "grand_total_paise" INTEGER NOT NULL,
    "tax_configuration_snapshot" JSONB NOT NULL,
    "is_manual_issuance" BOOLEAN NOT NULL DEFAULT false,
    "issued_by_user_id" UUID,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMPTZ(6),
    "voided_by_user_id" UUID,
    "void_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "line_number" INTEGER NOT NULL,
    "order_item_id" UUID,
    "product_id" UUID,
    "product_variant_id" UUID,
    "tax_classification_id" UUID NOT NULL,
    "product_name_snapshot" VARCHAR(200) NOT NULL,
    "variant_name_snapshot" VARCHAR(120),
    "sku_snapshot" VARCHAR(64) NOT NULL,
    "hsn_sac_snapshot" VARCHAR(16) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price_paise" INTEGER NOT NULL,
    "gross_line_amount_paise" INTEGER NOT NULL,
    "discount_allocation_paise" INTEGER NOT NULL DEFAULT 0,
    "taxable_value_paise" INTEGER NOT NULL,
    "gst_rate_bps" INTEGER NOT NULL,
    "cgst_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "sgst_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "igst_rate_bps" INTEGER NOT NULL DEFAULT 0,
    "cgst_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "sgst_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "igst_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "total_tax_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "final_line_amount_paise" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_documents" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "document_format" "InvoiceDocumentFormat" NOT NULL DEFAULT 'PDF',
    "bucket_name" VARCHAR(120) NOT NULL,
    "storage_object_key" VARCHAR(512) NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL DEFAULT 'application/pdf',
    "file_size_bytes" INTEGER,
    "sha256_checksum" VARCHAR(64),
    "generation_status" "InvoiceDocumentStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_retries" INTEGER NOT NULL DEFAULT 5,
    "locked_at" TIMESTAMPTZ(6),
    "next_retry_at" TIMESTAMPTZ(6),
    "generated_at" TIMESTAMPTZ(6),
    "safe_error_code" VARCHAR(80),
    "safe_error_message" VARCHAR(300),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "invoice_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_audit_events" (
    "id" UUID NOT NULL,
    "invoice_id" UUID,
    "order_id" UUID,
    "event_type" "InvoiceAuditEventType" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "correlation_id" VARCHAR(128),
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "company_tax_profiles_version_key" ON "company_tax_profiles"("version");

-- CreateIndex
CREATE INDEX "company_tax_profiles_is_active_effective_from_effective_to_idx" ON "company_tax_profiles"("is_active", "effective_from", "effective_to");

-- CreateIndex
CREATE INDEX "product_tax_classifications_product_id_is_active_effective__idx" ON "product_tax_classifications"("product_id", "is_active", "effective_from", "effective_to");

-- CreateIndex
CREATE INDEX "product_tax_classifications_product_variant_id_is_active_ef_idx" ON "product_tax_classifications"("product_variant_id", "is_active", "effective_from", "effective_to");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_number_sequences_financial_year_invoice_series_key" ON "invoice_number_sequences"("financial_year", "invoice_series");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_invoice_number_key" ON "invoices"("invoice_number");

-- CreateIndex
CREATE INDEX "invoices_order_id_status_idx" ON "invoices"("order_id", "status");

-- CreateIndex
CREATE INDEX "invoices_payment_id_idx" ON "invoices"("payment_id");

-- CreateIndex
CREATE INDEX "invoices_invoice_type_issued_at_idx" ON "invoices"("invoice_type", "issued_at");

-- CreateIndex
CREATE INDEX "invoices_financial_year_issued_at_idx" ON "invoices"("financial_year", "issued_at");

-- CreateIndex
CREATE INDEX "invoices_issued_at_idx" ON "invoices"("issued_at");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_financial_year_invoice_series_sequence_number_key" ON "invoices"("financial_year", "invoice_series", "sequence_number");

-- CreateIndex
CREATE INDEX "invoice_lines_invoice_id_idx" ON "invoice_lines"("invoice_id");

-- CreateIndex
CREATE INDEX "invoice_lines_product_id_idx" ON "invoice_lines"("product_id");

-- CreateIndex
CREATE INDEX "invoice_lines_product_variant_id_idx" ON "invoice_lines"("product_variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_lines_invoice_id_line_number_key" ON "invoice_lines"("invoice_id", "line_number");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_documents_invoice_id_key" ON "invoice_documents"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_documents_storage_object_key_key" ON "invoice_documents"("storage_object_key");

-- CreateIndex
CREATE INDEX "invoice_documents_generation_status_next_retry_at_created_a_idx" ON "invoice_documents"("generation_status", "next_retry_at", "created_at");

-- CreateIndex
CREATE INDEX "invoice_audit_events_invoice_id_recorded_at_idx" ON "invoice_audit_events"("invoice_id", "recorded_at");

-- CreateIndex
CREATE INDEX "invoice_audit_events_order_id_recorded_at_idx" ON "invoice_audit_events"("order_id", "recorded_at");

-- CreateIndex
CREATE INDEX "invoice_audit_events_event_type_recorded_at_idx" ON "invoice_audit_events"("event_type", "recorded_at");

-- CreateIndex
CREATE INDEX "refunds_original_invoice_id_idx" ON "refunds"("original_invoice_id");

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_original_invoice_id_fkey" FOREIGN KEY ("original_invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_tax_profiles" ADD CONSTRAINT "company_tax_profiles_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_tax_profiles" ADD CONSTRAINT "company_tax_profiles_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_tax_classifications" ADD CONSTRAINT "product_tax_classifications_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_tax_classifications" ADD CONSTRAINT "product_tax_classifications_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_tax_classifications" ADD CONSTRAINT "product_tax_classifications_configured_by_user_id_fkey" FOREIGN KEY ("configured_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_tax_classifications" ADD CONSTRAINT "product_tax_classifications_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_company_tax_profile_id_fkey" FOREIGN KEY ("company_tax_profile_id") REFERENCES "company_tax_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_buyer_business_profile_id_fkey" FOREIGN KEY ("buyer_business_profile_id") REFERENCES "business_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_issued_by_user_id_fkey" FOREIGN KEY ("issued_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_voided_by_user_id_fkey" FOREIGN KEY ("voided_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_tax_classification_id_fkey" FOREIGN KEY ("tax_classification_id") REFERENCES "product_tax_classifications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_documents" ADD CONSTRAINT "invoice_documents_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_audit_events" ADD CONSTRAINT "invoice_audit_events_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_audit_events" ADD CONSTRAINT "invoice_audit_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_audit_events" ADD CONSTRAINT "invoice_audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Partial Unique Indexes
CREATE UNIQUE INDEX "uq_company_tax_profiles_single_active"
  ON "company_tax_profiles"("is_active")
  WHERE "is_active" = true;

CREATE UNIQUE INDEX "uq_invoices_issued_order"
  ON "invoices"("order_id")
  WHERE "status" = 'ISSUED';

-- Check Constraints
ALTER TABLE "company_tax_profiles"
  ADD CONSTRAINT "chk_company_tax_profiles_valid"
  CHECK (
    "version" > 0
    AND "financial_year_start_month" BETWEEN 1 AND 12
    AND "gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'
    AND "state_code" ~ '^[0-9]{2}$'
    AND ("effective_to" IS NULL OR "effective_to" > "effective_from")
    AND ("delivery_charge_gst_rate_bps" IS NULL OR ("delivery_charge_gst_rate_bps" >= 0 AND "delivery_charge_gst_rate_bps" <= 10000))
  );

ALTER TABLE "product_tax_classifications"
  ADD CONSTRAINT "chk_product_tax_classifications_valid"
  CHECK (
    "tax_rate_bps" >= 0
    AND "tax_rate_bps" <= 10000
    AND char_length(trim("hsn_sac_code")) >= 2
    AND ("effective_to" IS NULL OR "effective_to" > "effective_from")
  );

ALTER TABLE "invoice_number_sequences"
  ADD CONSTRAINT "chk_invoice_number_sequences_non_negative"
  CHECK ("last_allocated_sequence" >= 0);

ALTER TABLE "invoices"
  ADD CONSTRAINT "chk_invoices_currency_and_amounts"
  CHECK (
    "currency" = 'INR'
    AND "sequence_number" > 0
    AND "total_item_value_paise" > 0
    AND "discount_amount_paise" >= 0
    AND "taxable_value_paise" >= 0
    AND "cgst_amount_paise" >= 0
    AND "sgst_amount_paise" >= 0
    AND "igst_amount_paise" >= 0
    AND "total_tax_amount_paise" = ("cgst_amount_paise" + "sgst_amount_paise" + "igst_amount_paise")
    AND (
      ("supply_type" = 'INTRA_STATE' AND "igst_amount_paise" = 0)
      OR ("supply_type" = 'INTER_STATE' AND "cgst_amount_paise" = 0 AND "sgst_amount_paise" = 0)
    )
    AND "delivery_charge_paise" >= 0
    AND "packaging_fee_paise" >= 0
    AND "grand_total_paise" >= 0
    AND "seller_state_code" ~ '^[0-9]{2}$'
    AND "place_of_supply_state_code" ~ '^[0-9]{2}$'
  );

ALTER TABLE "invoice_lines"
  ADD CONSTRAINT "chk_invoice_lines_amounts"
  CHECK (
    "line_number" > 0
    AND "quantity" > 0
    AND "unit_price_paise" > 0
    AND "gross_line_amount_paise" = ("unit_price_paise" * "quantity")
    AND "discount_allocation_paise" >= 0
    AND "discount_allocation_paise" <= "gross_line_amount_paise"
    AND "taxable_value_paise" >= 0
    AND "gst_rate_bps" >= 0
    AND "gst_rate_bps" <= 10000
    AND "total_tax_amount_paise" = ("cgst_amount_paise" + "sgst_amount_paise" + "igst_amount_paise")
    AND "final_line_amount_paise" = ("taxable_value_paise" + "total_tax_amount_paise")
  );

ALTER TABLE "invoice_documents"
  ADD CONSTRAINT "chk_invoice_documents_valid"
  CHECK (
    "attempt_count" >= 0
    AND "max_retries" > 0
    AND ("file_size_bytes" IS NULL OR "file_size_bytes" > 0)
    AND ("sha256_checksum" IS NULL OR "sha256_checksum" ~ '^[0-9a-f]{64}$')
  );

-- Immutability Triggers
CREATE OR REPLACE FUNCTION "fn_invoices_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Invoices are immutable financial records and cannot be deleted.';
  END IF;

  IF OLD."status" = 'ISSUED'
     AND NEW."status" = 'VOIDED'
     AND NEW."invoice_number" = OLD."invoice_number"
     AND NEW."order_id" = OLD."order_id"
     AND NEW."payment_id" = OLD."payment_id"
     AND NEW."company_tax_profile_id" = OLD."company_tax_profile_id"
     AND NEW."invoice_type" = OLD."invoice_type"
     AND NEW."financial_year" = OLD."financial_year"
     AND NEW."invoice_series" = OLD."invoice_series"
     AND NEW."sequence_number" = OLD."sequence_number"
     AND NEW."total_item_value_paise" = OLD."total_item_value_paise"
     AND NEW."discount_amount_paise" = OLD."discount_amount_paise"
     AND NEW."taxable_value_paise" = OLD."taxable_value_paise"
     AND NEW."cgst_amount_paise" = OLD."cgst_amount_paise"
     AND NEW."sgst_amount_paise" = OLD."sgst_amount_paise"
     AND NEW."igst_amount_paise" = OLD."igst_amount_paise"
     AND NEW."total_tax_amount_paise" = OLD."total_tax_amount_paise"
     AND NEW."grand_total_paise" = OLD."grand_total_paise"
     AND NEW."seller_gstin" = OLD."seller_gstin"
     AND NEW."buyer_name" = OLD."buyer_name"
     AND NEW."issued_at" = OLD."issued_at" THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Issued invoice financial fields and snapshots are immutable and cannot be modified.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_invoices_immutable"
BEFORE UPDATE OR DELETE ON "invoices"
FOR EACH ROW
EXECUTE FUNCTION "fn_invoices_immutable"();

CREATE OR REPLACE FUNCTION "fn_invoice_child_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Historical invoice records in table % are immutable and cannot be modified or deleted.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_invoice_lines_immutable"
BEFORE UPDATE OR DELETE ON "invoice_lines"
FOR EACH ROW
EXECUTE FUNCTION "fn_invoice_child_immutable"();

CREATE TRIGGER "trg_invoice_audit_events_immutable"
BEFORE UPDATE OR DELETE ON "invoice_audit_events"
FOR EACH ROW
EXECUTE FUNCTION "fn_invoice_child_immutable"();

CREATE OR REPLACE FUNCTION "fn_invoice_documents_immutable_generated"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Invoice documents cannot be deleted.';
  END IF;

  IF OLD."generation_status" = 'GENERATED' THEN
    IF NEW."storage_object_key" <> OLD."storage_object_key"
       OR NEW."bucket_name" <> OLD."bucket_name"
       OR NEW."sha256_checksum" IS DISTINCT FROM OLD."sha256_checksum"
       OR NEW."file_size_bytes" IS DISTINCT FROM OLD."file_size_bytes"
       OR NEW."mime_type" <> OLD."mime_type" THEN
      RAISE EXCEPTION 'Generated invoice document metadata and checksum cannot be overwritten.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_invoice_documents_protect_generated"
BEFORE UPDATE OR DELETE ON "invoice_documents"
FOR EACH ROW
EXECUTE FUNCTION "fn_invoice_documents_immutable_generated"();
