# GST Credit Note Database Schema (`apps/api/prisma/schema.prisma`)

Migration: `20261218180552_add_gst_credit_notes`

## Models Added

- **`CompanyTaxProfile` extensions**:
  - `credit_note_series` (`VARCHAR(16)`, default `'CN'`)
  - `auto_issue_credit_notes_on_approved` (`BOOLEAN`, default `false`)
- **`CreditNoteNumberSequence`** (`credit_note_number_sequences`): Transactionally locked sequence counter keyed uniquely by `(financial_year, credit_note_series)`. Sequences are allocated strictly upon transition to `ISSUED` (never on draft preparation or failed authorization).
- **`CreditNote`** (`credit_notes`):
  - Linked to `Invoice`, `Refund`, `CustomerOrder`, and `CompanyTaxProfile`.
  - Supports `CreditNoteType` (`GST`, `COMMERCIAL`) and `CreditNoteStatus` (`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `ISSUED`, `VOIDED`).
  - Preserves immutable seller, buyer, original invoice number/date, place-of-supply, taxable adjustment, CGST/SGST/IGST adjustments, delivery/other/rounding adjustments, and integer `total_credit_note_amount_paise`.
- **`CreditNoteLine`** (`credit_note_lines`): Per-line allocation snapshot linked optionally to `InvoiceLine` (`creditedQuantity`, `creditedTaxableValuePaise`, `originalGstRateBps`, CGST/SGST/IGST adjustments, `finalCreditedLineAmountPaise`).
- **`CreditNoteStatusHistory`** (`credit_note_status_history`): Immutable status transition log tracking actor, source, reason, correlation reference, and timestamp.
- **`CreditNoteDocument`** (`credit_note_documents`): Private MinIO PDF storage metadata (`bucketName`, `storageObjectKey`, `fileName`, `mimeType`, `fileSizeBytes`, `sha256Checksum`, `generationStatus`).
- **`CreditNoteAuditEvent`** (`credit_note_audit_events`): Append-only financial audit events.

## Database Constraints & Triggers

- CHECK constraints validate `currency = 'INR'`, `total_tax_adjustment_paise = cgst + sgst + igst`, intra/inter-state mutual exclusion, non-negative adjustments, line reconciliation, and mandatory numbering/timestamp fields when `status = 'ISSUED'`.
- PL/pgSQL triggers:
  - `trg_credit_notes_immutable`: Blocks `DELETE`, permits pre-issuance workflow updates (`DRAFT`, `PENDING_APPROVAL`, `APPROVED`), permits only `ISSUED -> VOIDED` with all financial snapshots untouched, and blocks edits on finalized records.
  - `trg_credit_note_lines_immutable`, `trg_credit_note_status_history_immutable`, and `trg_credit_note_audit_events_immutable`: Block any `UPDATE` or `DELETE`.
  - `trg_credit_note_documents_protect_generated`: Blocks `DELETE` and blocks altering `storage_object_key`, `bucket_name`, `sha256_checksum`, `file_size_bytes`, or `mime_type` once `GENERATED`.
