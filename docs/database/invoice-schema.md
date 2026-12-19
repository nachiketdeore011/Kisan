# GST Invoice Database Schema (`apps/api/prisma/schema.prisma`)

Migration: `20261216190318_add_gst_invoice_system`

## Core Models

- **`CompanyTaxProfile`** (`company_tax_profiles`): Versioned seller GST profile (legal business name, optional trade name, GSTIN, registered address, state name/code, invoice & credit-note series, `Asia/Kolkata` FY start month, configurable delivery/pickup issuance triggers, discount allocation policy, rounding policy, delivery tax policy, CA review reference, effective window). Enforced by partial unique index `uq_company_tax_profiles_single_active` (`WHERE is_active = true`) and CHECK constraints on GSTIN format, state code, FY start month, and effective dates.
- **`ProductTaxClassification`** (`product_tax_classifications`): Effective-dated, versioned product/variant HSN/SAC and GST basis-point rates (`taxRateBps`), optionally storing a CA verification reference.
- **`InvoiceNumberSequence`** (`invoice_number_sequences`): Transactional sequence counter keyed uniquely by `(financial_year, invoice_series)` for concurrency-safe gapless/unique numbering.
- **`Invoice`** (`invoices`): Immutable financial snapshot per issued order:
  - Enforced single `ISSUED` invoice per order via partial unique index `uq_invoices_issued_order` (`WHERE status = 'ISSUED'`).
  - Integer paise monetary totals (`totalItemValuePaise`, `discountAmountPaise`, `taxableValuePaise`, `cgstAmountPaise`, `sgstAmountPaise`, `igstAmountPaise`, `totalTaxAmountPaise`, `deliveryChargePaise`, `packagingFeePaise`, `roundingAdjustmentPaise`, `grandTotalPaise`).
  - Seller, buyer (`B2C` or verified `B2B` `BusinessProfile` snapshot), billing/shipping address snapshots, `place_of_supply_state_code`, `supply_type` (`INTRA_STATE` / `INTER_STATE`), `tax_configuration_snapshot`, and `credit_note_eligibility_status`.
- **`InvoiceLine`** (`invoice_lines`): Immutable per-line snapshot (`productNameSnapshot`, `variantNameSnapshot`, `skuSnapshot`, `hsnSacSnapshot`, `quantity`, `unitPricePaise`, `grossLineAmountPaise`, `discountAllocationPaise`, `taxableValuePaise`, `gstRateBps`, `cgstAmountPaise`, `sgstAmountPaise`, `igstAmountPaise`, `totalTaxAmountPaise`, `finalLineAmountPaise`).
- **`InvoiceDocument`** (`invoice_documents`): Metadata for the privately stored PDF in MinIO (`bucketName`, `storageObjectKey`, `fileName`, `mimeType`, `fileSizeBytes`, `sha256Checksum`, `generationStatus`, retry tracking, safe error fields).
- **`InvoiceAuditEvent`** (`invoice_audit_events`): Append-only audit log of generation, issuance, voiding, PDF generation failures/retries, and admin/customer downloads.
- **`Refund.originalInvoiceId`**: Optional foreign key linking refunds to the original `ISSUED` invoice for Task 14 credit notes without mutating the invoice itself.

## Database Integrity & Immutability

- PostgreSQL CHECK constraints enforce integer reconciliation (`total_tax_amount_paise = cgst + sgst + igst`, `final_line_amount_paise = taxable + tax`, `INTRA_STATE` zero IGST vs `INTER_STATE` zero CGST/SGST).
- PL/pgSQL triggers:
  - `trg_invoices_immutable`: Blocks `DELETE` and blocks `UPDATE` on financial fields/snapshots once `ISSUED` (allowing only `ISSUED -> VOIDED` with all monetary fields unchanged).
  - `trg_invoice_lines_immutable` and `trg_invoice_audit_events_immutable`: Block any `UPDATE` or `DELETE`.
  - `trg_invoice_documents_protect_generated`: Blocks `DELETE` and protects `storage_object_key`, `bucket_name`, `sha256_checksum`, `file_size_bytes`, and `mime_type` once `generation_status = 'GENERATED'`.
