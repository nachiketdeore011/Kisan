-- Partial Unique Index for single active support configuration
CREATE UNIQUE INDEX "uq_support_configurations_single_active"
  ON "support_configurations"("is_active")
  WHERE "is_active" = true;

-- Check Constraints
ALTER TABLE "support_configurations"
  ADD CONSTRAINT "chk_support_configurations_valid"
  CHECK (
    "reopen_window_days" >= 0
    AND "max_attachment_size_bytes" > 0
    AND "max_attachments_per_message" > 0
  );

ALTER TABLE "support_ticket_number_sequences"
  ADD CONSTRAINT "chk_support_ticket_number_sequences_non_negative"
  CHECK ("last_allocated_sequence" >= 0);

ALTER TABLE "support_attachments"
  ADD CONSTRAINT "chk_support_attachments_valid"
  CHECK (
    "file_size_bytes" > 0
    AND "sha256_checksum" ~ '^[0-9a-f]{64}$'
  );

-- Append-Only History & Audit Immutability Triggers
CREATE OR REPLACE FUNCTION "fn_support_history_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Support history and audit records in table % are immutable and cannot be modified or deleted.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_support_ticket_status_history_immutable"
BEFORE UPDATE OR DELETE ON "support_ticket_status_history"
FOR EACH ROW
EXECUTE FUNCTION "fn_support_history_immutable"();

CREATE TRIGGER "trg_support_ticket_assignment_history_immutable"
BEFORE UPDATE OR DELETE ON "support_ticket_assignment_history"
FOR EACH ROW
EXECUTE FUNCTION "fn_support_history_immutable"();

CREATE TRIGGER "trg_support_audit_events_immutable"
BEFORE UPDATE OR DELETE ON "support_audit_events"
FOR EACH ROW
EXECUTE FUNCTION "fn_support_history_immutable"();

CREATE OR REPLACE FUNCTION "fn_support_messages_protect_delete"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Support conversation messages cannot be deleted.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_support_messages_no_delete"
BEFORE DELETE ON "support_messages"
FOR EACH ROW
EXECUTE FUNCTION "fn_support_messages_protect_delete"();
