-- Backfill existing approved/suspended business account statuses
UPDATE "business_profiles" SET "account_status" = 'ACTIVE' WHERE "verification_status" = 'APPROVED' AND "account_status" = 'PENDING';
UPDATE "business_profiles" SET "account_status" = 'SUSPENDED' WHERE "verification_status" = 'SUSPENDED' AND "account_status" = 'PENDING';
UPDATE "business_profiles" SET "account_status" = 'REJECTED' WHERE "verification_status" = 'REJECTED' AND "account_status" = 'PENDING';

-- Check constraints for B2B wholesale pricing & commercial controls
ALTER TABLE "business_variant_price_tiers" ADD CONSTRAINT "chk_b2b_variant_price_tier_qty" CHECK ("min_quantity" >= 1 AND ("max_quantity" IS NULL OR "max_quantity" >= "min_quantity"));
ALTER TABLE "business_variant_price_tiers" ADD CONSTRAINT "chk_b2b_variant_price_tier_price" CHECK ("unit_price_paise" > 0);
ALTER TABLE "business_variant_commercial_controls" ADD CONSTRAINT "chk_b2b_variant_control_qty" CHECK ("min_order_quantity" >= 1 AND ("max_order_quantity" IS NULL OR "max_order_quantity" >= "min_order_quantity"));
ALTER TABLE "business_profiles" ADD CONSTRAINT "chk_b2b_business_min_order_nonneg" CHECK ("min_order_value_paise" IS NULL OR "min_order_value_paise" >= 0);
ALTER TABLE "business_profiles" ADD CONSTRAINT "chk_b2b_business_max_qty_pos" CHECK ("max_order_quantity" IS NULL OR "max_order_quantity" >= 1);

-- Partial unique indexes
CREATE UNIQUE INDEX "uq_business_commerce_config_single_active" ON "business_commerce_configurations" ("is_active") WHERE "is_active" = true;
CREATE UNIQUE INDEX "uq_business_pricing_assignment_single_active" ON "business_pricing_assignments" ("business_profile_id") WHERE "is_active" = true AND "approval_status" = 'APPROVED';

-- Immutability triggers for append-only B2B history & audit tables
CREATE OR REPLACE FUNCTION fn_business_history_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'B2B history and audit tables are append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_business_price_history_immutable
  BEFORE UPDATE OR DELETE ON "business_price_history"
  FOR EACH ROW EXECUTE FUNCTION fn_business_history_immutable();

CREATE TRIGGER trg_business_application_status_history_immutable
  BEFORE UPDATE OR DELETE ON "business_application_status_history"
  FOR EACH ROW EXECUTE FUNCTION fn_business_history_immutable();

CREATE TRIGGER trg_business_audit_events_immutable
  BEFORE UPDATE OR DELETE ON "business_audit_events"
  FOR EACH ROW EXECUTE FUNCTION fn_business_history_immutable();