-- AlterTable
ALTER TABLE "serviceability_rules" ADD COLUMN "min_order_value_paise" INTEGER;

-- Add check constraint
ALTER TABLE "serviceability_rules" ADD CONSTRAINT "chk_serviceability_min_order_value_nonneg" CHECK ("min_order_value_paise" IS NULL OR "min_order_value_paise" >= 0);
