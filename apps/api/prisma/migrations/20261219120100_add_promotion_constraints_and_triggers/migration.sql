-- Task 19 DB-level financial integrity, concurrency uniqueness & immutable audit triggers

ALTER TABLE "promotion_campaigns"
  ADD CONSTRAINT "chk_promotion_campaign_dates" CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "chk_promotion_campaign_limits" CHECK (
    ("global_usage_limit" IS NULL OR "global_usage_limit" > 0) AND
    ("per_customer_usage_limit" IS NULL OR "per_customer_usage_limit" > 0) AND
    ("max_total_discount_budget_paise" IS NULL OR "max_total_discount_budget_paise" >= 0)
  );

ALTER TABLE "promotion_rules"
  ADD CONSTRAINT "chk_promotion_rule_values" CHECK (
    ("discount_bps" IS NULL OR ("discount_bps" > 0 AND "discount_bps" <= 10000)) AND
    ("discount_amount_paise" IS NULL OR "discount_amount_paise" >= 0) AND
    ("max_discount_amount_paise" IS NULL OR "max_discount_amount_paise" >= 0) AND
    ("min_order_value_paise" IS NULL OR "min_order_value_paise" >= 0) AND
    ("min_order_quantity" IS NULL OR "min_order_quantity" > 0) AND
    ("max_order_quantity" IS NULL OR ("min_order_quantity" IS NOT NULL AND "max_order_quantity" >= "min_order_quantity"))
  );

ALTER TABLE "coupons"
  ADD CONSTRAINT "chk_coupon_dates_and_limits" CHECK (
    ("ends_at" > "starts_at") AND
    ("discount_bps" IS NULL OR ("discount_bps" > 0 AND "discount_bps" <= 10000)) AND
    ("discount_amount_paise" IS NULL OR "discount_amount_paise" >= 0) AND
    ("max_discount_amount_paise" IS NULL OR "max_discount_amount_paise" >= 0) AND
    ("min_order_value_paise" IS NULL OR "min_order_value_paise" >= 0) AND
    ("global_usage_limit" IS NULL OR "global_usage_limit" > 0) AND
    ("per_customer_usage_limit" IS NULL OR "per_customer_usage_limit" > 0) AND
    ("business_specific_limit" IS NULL OR "business_specific_limit" > 0)
  );

ALTER TABLE "promotion_usages"
  ADD CONSTRAINT "chk_promotion_usage_amount_non_negative" CHECK ("discount_amount_paise" >= 0);

-- Prevent duplicate active/consumed usages for the same order+coupon or order+campaign (automatic promo)
CREATE UNIQUE INDEX "uq_promotion_usage_order_coupon"
  ON "promotion_usages" ("order_id", "coupon_id")
  WHERE "order_id" IS NOT NULL AND "coupon_id" IS NOT NULL AND "usage_status" IN ('RESERVED', 'CONSUMED');

CREATE UNIQUE INDEX "uq_promotion_usage_order_campaign"
  ON "promotion_usages" ("order_id", "campaign_id")
  WHERE "order_id" IS NOT NULL AND "coupon_id" IS NULL AND "usage_status" IN ('RESERVED', 'CONSUMED');

-- Immutability triggers on promotion history and audit tables
CREATE OR REPLACE FUNCTION fn_promotion_history_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Promotion audit and history tables are strictly append-only (table: %)', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_promotion_usage_history_immutable
  BEFORE UPDATE OR DELETE ON "promotion_usage_history"
  FOR EACH ROW EXECUTE FUNCTION fn_promotion_history_immutable();

CREATE TRIGGER trg_promotion_approval_history_immutable
  BEFORE UPDATE OR DELETE ON "promotion_approval_history"
  FOR EACH ROW EXECUTE FUNCTION fn_promotion_history_immutable();

CREATE TRIGGER trg_promotion_audit_events_immutable
  BEFORE UPDATE OR DELETE ON "promotion_audit_events"
  FOR EACH ROW EXECUTE FUNCTION fn_promotion_history_immutable();
