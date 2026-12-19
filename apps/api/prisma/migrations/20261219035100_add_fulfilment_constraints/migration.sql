-- Single active fulfilment configuration
CREATE UNIQUE INDEX "uq_fulfilment_configurations_single_active"
  ON "fulfilment_configurations"("is_active")
  WHERE "is_active" = true;

ALTER TABLE "fulfilment_configurations"
  ADD CONSTRAINT "chk_fulfilment_configurations_bounds"
  CHECK (
    "max_delivery_attempts" > 0
    AND "otp_expiry_minutes" > 0
    AND "max_otp_attempts" > 0
    AND "qr_expiry_minutes" > 0
    AND "preorder_prep_offset_days" >= 0
    AND ("preorder_cutoff_weekday" IS NULL OR ("preorder_cutoff_weekday" >= 0 AND "preorder_cutoff_weekday" <= 6))
  );

-- Pricing rule invariants
ALTER TABLE "delivery_pricing_rules"
  ADD CONSTRAINT "chk_delivery_pricing_rules_valid"
  CHECK (
    "base_charge_paise" >= 0
    AND "additional_distance_charge_paise" >= 0
    AND "additional_weight_charge_paise" >= 0
    AND "min_charge_paise" >= 0
    AND "max_charge_paise" >= "min_charge_paise"
    AND "base_distance_km" >= 0
    AND "additional_distance_km_step" > 0
    AND "base_weight_grams" >= 0
    AND "additional_weight_grams_step" > 0
    AND ("effective_to" IS NULL OR "effective_to" > "effective_from")
  );

-- Serviceability rule invariants
ALTER TABLE "serviceability_rules"
  ADD CONSTRAINT "chk_serviceability_rules_valid"
  CHECK (
    cardinality("supported_fulfilment_types") >= 1
    AND ("distance_km" IS NULL OR "distance_km" >= 0)
    AND ("effective_to" IS NULL OR "effective_to" > "effective_from")
  );

-- Slot capacity & time window invariants
ALTER TABLE "delivery_slots"
  ADD CONSTRAINT "chk_delivery_slots_capacity_and_window"
  CHECK (
    "capacity" > 0
    AND "booked_capacity" >= 0
    AND "booked_capacity" <= "capacity"
    AND "end_time" > "start_time"
  );

-- Enforce single ACTIVE slot reservation per fulfilment
CREATE UNIQUE INDEX "uq_delivery_slot_reservations_active_fulfilment"
  ON "delivery_slot_reservations"("fulfilment_id")
  WHERE "status" = 'ACTIVE';

-- Delivery agent capacity & staff link invariants
ALTER TABLE "delivery_agents"
  ADD CONSTRAINT "chk_delivery_agents_bounds"
  CHECK (
    "max_active_assignments" > 0
    AND "current_active_assignments" >= 0
    AND "current_active_assignments" <= "max_active_assignments"
    AND ("agent_type" <> 'STAFF' OR "staff_user_id" IS NOT NULL)
  );

-- Enforce single active delivery assignment per fulfilment
CREATE UNIQUE INDEX "uq_delivery_assignments_active_fulfilment"
  ON "delivery_assignments"("fulfilment_id")
  WHERE "status" IN ('ASSIGNED', 'ACCEPTED', 'OUT_FOR_DELIVERY');

-- Fulfilment counters & charges non-negative
ALTER TABLE "fulfilments"
  ADD CONSTRAINT "chk_fulfilments_non_negative"
  CHECK (
    "delivery_charge_paise" >= 0
    AND "reschedule_count" >= 0
    AND "attempt_count" >= 0
  );

-- Delivery attempts & verifications invariants
ALTER TABLE "delivery_attempts"
  ADD CONSTRAINT "chk_delivery_attempts_number_positive"
  CHECK ("attempt_number" > 0);

ALTER TABLE "delivery_verifications"
  ADD CONSTRAINT "chk_delivery_verifications_attempts"
  CHECK (
    "failed_attempt_count" >= 0
    AND "max_failed_attempts" > 0
  );

-- Append-only immutability for fulfilment status history and audit log
CREATE OR REPLACE FUNCTION "fn_fulfilment_history_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Fulfilment history and audit records are immutable and cannot be modified or deleted.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_fulfilment_status_history_immutable"
BEFORE UPDATE OR DELETE ON "fulfilment_status_history"
FOR EACH ROW
EXECUTE FUNCTION "fn_fulfilment_history_immutable"();

CREATE TRIGGER "trg_fulfilment_audit_events_immutable"
BEFORE UPDATE OR DELETE ON "fulfilment_audit_events"
FOR EACH ROW
EXECUTE FUNCTION "fn_fulfilment_history_immutable"();
