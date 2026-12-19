-- CreateEnum
CREATE TYPE "SupplierType" AS ENUM ('MANUFACTURER', 'FARMER_OR_PRODUCER', 'DISTRIBUTOR', 'WHOLESALER', 'OTHER');

-- CreateEnum
CREATE TYPE "SupplierStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "WarehouseStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "WarehouseStorageType" AS ENUM ('AMBIENT', 'COOL_DRY', 'COLD_STORAGE', 'QUARANTINE', 'BULK_RACK', 'PACKAGING');

-- CreateEnum
CREATE TYPE "PurchaseReceiptStatus" AS ENUM ('DRAFT', 'EXPECTED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'INSPECTION_PENDING', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InventoryBatchStatus" AS ENUM ('QUARANTINED', 'RELEASED', 'ON_HOLD', 'REJECTED', 'EXPIRED', 'DEPLETED');

-- CreateEnum
CREATE TYPE "BatchInspectionStatus" AS ENUM ('PENDING', 'PASSED', 'PARTIALLY_PASSED', 'FAILED');

-- CreateEnum
CREATE TYPE "InventoryInspectionType" AS ENUM ('PACKAGING_CHECK', 'QUANTITY_CHECK', 'QUALITY_CHECK', 'EXPIRY_CHECK', 'DOCUMENT_CHECK', 'OTHER');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('RECEIPT', 'RELEASE_FROM_QUARANTINE', 'RESERVATION', 'RESERVATION_RELEASE', 'SALE', 'CANCELLATION', 'RETURN', 'DAMAGE', 'EXPIRY', 'MANUAL_ADJUSTMENT', 'TRANSFER_IN', 'TRANSFER_OUT');

-- CreateEnum
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'COMMITTED', 'RELEASED', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "business_name" VARCHAR(200) NOT NULL,
    "supplier_code" VARCHAR(64) NOT NULL,
    "contact_person" VARCHAR(150) NOT NULL,
    "phone_number" VARCHAR(20) NOT NULL,
    "email" VARCHAR(255),
    "business_address" VARCHAR(400) NOT NULL,
    "pin_code" VARCHAR(10) NOT NULL,
    "gstin" VARCHAR(15),
    "supplier_type" "SupplierType" NOT NULL,
    "status" "SupplierStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouses" (
    "id" UUID NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "warehouse_code" VARCHAR(64) NOT NULL,
    "address" VARCHAR(400) NOT NULL,
    "city" VARCHAR(100) NOT NULL,
    "state" VARCHAR(100) NOT NULL,
    "pin_code" VARCHAR(10) NOT NULL,
    "contact_number" VARCHAR(20) NOT NULL,
    "status" "WarehouseStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_locations" (
    "id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "location_code" VARCHAR(64) NOT NULL,
    "storage_section" VARCHAR(80) NOT NULL,
    "shelf_or_rack_ref" VARCHAR(80) NOT NULL,
    "storage_type" "WarehouseStorageType" NOT NULL DEFAULT 'AMBIENT',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "warehouse_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_receipts" (
    "id" UUID NOT NULL,
    "grn_number" VARCHAR(64) NOT NULL,
    "supplier_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "supplier_invoice_number" VARCHAR(120),
    "receipt_status" "PurchaseReceiptStatus" NOT NULL DEFAULT 'DRAFT',
    "expected_arrival_date" DATE,
    "actual_received_date" TIMESTAMPTZ(6),
    "received_by_staff_id" UUID NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_receipt_items" (
    "id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "quantity_expected" INTEGER NOT NULL,
    "quantity_received" INTEGER NOT NULL DEFAULT 0,
    "quantity_accepted" INTEGER NOT NULL DEFAULT 0,
    "quantity_rejected" INTEGER NOT NULL DEFAULT 0,
    "unit_purchase_cost_paise" INTEGER NOT NULL,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_receipt_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_batches" (
    "id" UUID NOT NULL,
    "batch_number" VARCHAR(80) NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "purchase_receipt_item_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "warehouse_location_id" UUID,
    "manufacturing_date" DATE,
    "expiry_date" DATE,
    "received_date" TIMESTAMPTZ(6) NOT NULL,
    "received_quantity" INTEGER NOT NULL,
    "accepted_quantity" INTEGER NOT NULL DEFAULT 0,
    "rejected_quantity" INTEGER NOT NULL DEFAULT 0,
    "current_batch_quantity" INTEGER NOT NULL DEFAULT 0,
    "batch_status" "InventoryBatchStatus" NOT NULL DEFAULT 'QUARANTINED',
    "inspection_status" "BatchInspectionStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_inspections" (
    "id" UUID NOT NULL,
    "inventory_batch_id" UUID NOT NULL,
    "purchase_receipt_item_id" UUID,
    "inspection_type" "InventoryInspectionType" NOT NULL,
    "inspection_status" "BatchInspectionStatus" NOT NULL,
    "received_quantity" INTEGER NOT NULL,
    "accepted_quantity" INTEGER NOT NULL,
    "rejected_quantity" INTEGER NOT NULL,
    "inspection_notes" TEXT,
    "rejection_reason" TEXT,
    "inspection_date" TIMESTAMPTZ(6) NOT NULL,
    "inspected_by_staff_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inventory_inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_balances" (
    "id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "inventory_batch_id" UUID NOT NULL,
    "on_hand_quantity" INTEGER NOT NULL DEFAULT 0,
    "reserved_quantity" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_balances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "inventory_batch_id" UUID NOT NULL,
    "movement_type" "StockMovementType" NOT NULL,
    "quantity_change" INTEGER NOT NULL,
    "previous_quantity" INTEGER,
    "resulting_quantity" INTEGER,
    "reference_type" VARCHAR(64) NOT NULL,
    "reference_id" UUID,
    "reason" TEXT,
    "performed_by_staff_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_reservations" (
    "id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "inventory_batch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "reference_type" VARCHAR(64) NOT NULL,
    "reference_id" UUID NOT NULL,
    "reserved_quantity" INTEGER NOT NULL,
    "reservation_status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "reserved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "released_at" TIMESTAMPTZ(6),

    CONSTRAINT "inventory_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inventory_alert_settings" (
    "id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "low_stock_threshold" INTEGER NOT NULL,
    "enable_low_stock_alerts" BOOLEAN NOT NULL DEFAULT true,
    "enable_expiry_alerts" BOOLEAN NOT NULL DEFAULT true,
    "expiry_alert_days_before" INTEGER[] DEFAULT ARRAY[30, 15, 7]::INTEGER[],
    "dashboard_notifications_enabled" BOOLEAN NOT NULL DEFAULT true,
    "external_notifications_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "inventory_alert_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_supplier_code_key" ON "suppliers"("supplier_code");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_gstin_key" ON "suppliers"("gstin");

-- CreateIndex
CREATE INDEX "suppliers_status_idx" ON "suppliers"("status");

-- CreateIndex
CREATE INDEX "suppliers_supplier_type_idx" ON "suppliers"("supplier_type");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_warehouse_code_key" ON "warehouses"("warehouse_code");

-- CreateIndex
CREATE INDEX "warehouses_status_idx" ON "warehouses"("status");

-- CreateIndex
CREATE INDEX "warehouses_city_state_idx" ON "warehouses"("city", "state");

-- CreateIndex
CREATE INDEX "warehouse_locations_warehouse_id_is_active_idx" ON "warehouse_locations"("warehouse_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_locations_warehouse_id_location_code_key" ON "warehouse_locations"("warehouse_id", "location_code");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_locations_id_warehouse_id_key" ON "warehouse_locations"("id", "warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_receipts_grn_number_key" ON "purchase_receipts"("grn_number");

-- CreateIndex
CREATE INDEX "purchase_receipts_supplier_id_idx" ON "purchase_receipts"("supplier_id");

-- CreateIndex
CREATE INDEX "purchase_receipts_warehouse_id_receipt_status_idx" ON "purchase_receipts"("warehouse_id", "receipt_status");

-- CreateIndex
CREATE INDEX "purchase_receipts_received_by_staff_id_idx" ON "purchase_receipts"("received_by_staff_id");

-- CreateIndex
CREATE INDEX "purchase_receipt_items_receipt_id_idx" ON "purchase_receipt_items"("receipt_id");

-- CreateIndex
CREATE INDEX "purchase_receipt_items_product_variant_id_idx" ON "purchase_receipt_items"("product_variant_id");

-- CreateIndex
CREATE INDEX "inventory_batches_product_variant_id_batch_status_inspectio_idx" ON "inventory_batches"("product_variant_id", "batch_status", "inspection_status", "expiry_date", "received_date");

-- CreateIndex
CREATE INDEX "inventory_batches_warehouse_id_batch_status_idx" ON "inventory_batches"("warehouse_id", "batch_status");

-- CreateIndex
CREATE INDEX "inventory_batches_expiry_date_idx" ON "inventory_batches"("expiry_date");

-- CreateIndex
CREATE INDEX "inventory_batches_batch_number_idx" ON "inventory_batches"("batch_number");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_batches_product_variant_id_supplier_id_batch_numb_key" ON "inventory_batches"("product_variant_id", "supplier_id", "batch_number");

-- CreateIndex
CREATE INDEX "inventory_inspections_inventory_batch_id_inspection_date_idx" ON "inventory_inspections"("inventory_batch_id", "inspection_date");

-- CreateIndex
CREATE INDEX "inventory_inspections_inspected_by_staff_id_idx" ON "inventory_inspections"("inspected_by_staff_id");

-- CreateIndex
CREATE INDEX "inventory_balances_product_variant_id_warehouse_id_idx" ON "inventory_balances"("product_variant_id", "warehouse_id");

-- CreateIndex
CREATE INDEX "inventory_balances_inventory_batch_id_idx" ON "inventory_balances"("inventory_batch_id");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_balances_product_variant_id_warehouse_id_inventor_key" ON "inventory_balances"("product_variant_id", "warehouse_id", "inventory_batch_id");

-- CreateIndex
CREATE INDEX "stock_movements_product_variant_id_warehouse_id_created_at_idx" ON "stock_movements"("product_variant_id", "warehouse_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_inventory_batch_id_created_at_idx" ON "stock_movements"("inventory_batch_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_movement_type_created_at_idx" ON "stock_movements"("movement_type", "created_at");

-- CreateIndex
CREATE INDEX "inventory_reservations_reservation_status_expires_at_idx" ON "inventory_reservations"("reservation_status", "expires_at");

-- CreateIndex
CREATE INDEX "inventory_reservations_reference_type_reference_id_idx" ON "inventory_reservations"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "inventory_reservations_inventory_batch_id_reservation_statu_idx" ON "inventory_reservations"("inventory_batch_id", "reservation_status");

-- CreateIndex
CREATE UNIQUE INDEX "inventory_alert_settings_product_variant_id_key" ON "inventory_alert_settings"("product_variant_id");

-- CreateIndex
CREATE INDEX "inventory_alert_settings_enable_low_stock_alerts_low_stock__idx" ON "inventory_alert_settings"("enable_low_stock_alerts", "low_stock_threshold");

-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_received_by_staff_id_fkey" FOREIGN KEY ("received_by_staff_id") REFERENCES "staff_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "purchase_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_receipt_items" ADD CONSTRAINT "purchase_receipt_items_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_purchase_receipt_item_id_fkey" FOREIGN KEY ("purchase_receipt_item_id") REFERENCES "purchase_receipt_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_warehouse_location_id_warehouse_id_fkey" FOREIGN KEY ("warehouse_location_id", "warehouse_id") REFERENCES "warehouse_locations"("id", "warehouse_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_inspections" ADD CONSTRAINT "inventory_inspections_inventory_batch_id_fkey" FOREIGN KEY ("inventory_batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_inspections" ADD CONSTRAINT "inventory_inspections_purchase_receipt_item_id_fkey" FOREIGN KEY ("purchase_receipt_item_id") REFERENCES "purchase_receipt_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_inspections" ADD CONSTRAINT "inventory_inspections_inspected_by_staff_id_fkey" FOREIGN KEY ("inspected_by_staff_id") REFERENCES "staff_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_inventory_batch_id_fkey" FOREIGN KEY ("inventory_batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_inventory_batch_id_fkey" FOREIGN KEY ("inventory_batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_performed_by_staff_id_fkey" FOREIGN KEY ("performed_by_staff_id") REFERENCES "staff_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_inventory_batch_id_fkey" FOREIGN KEY ("inventory_batch_id") REFERENCES "inventory_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_alert_settings" ADD CONSTRAINT "inventory_alert_settings_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Supplier GSTIN validation when provided
ALTER TABLE "suppliers"
  ADD CONSTRAINT "chk_suppliers_gstin_format"
  CHECK ("gstin" IS NULL OR "gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$');

-- Purchase receipt item integer package quantity & cost bounds
ALTER TABLE "purchase_receipt_items"
  ADD CONSTRAINT "chk_receipt_items_quantities_valid"
  CHECK (
    "quantity_expected" > 0
    AND "quantity_received" >= 0
    AND "quantity_accepted" >= 0
    AND "quantity_rejected" >= 0
    AND ("quantity_accepted" + "quantity_rejected") <= "quantity_received"
  );

ALTER TABLE "purchase_receipt_items"
  ADD CONSTRAINT "chk_receipt_items_cost_non_negative"
  CHECK ("unit_purchase_cost_paise" >= 0);

-- Inventory batch quantity, date, and release constraints
ALTER TABLE "inventory_batches"
  ADD CONSTRAINT "chk_inventory_batches_quantities_valid"
  CHECK (
    "received_quantity" > 0
    AND "accepted_quantity" >= 0
    AND "rejected_quantity" >= 0
    AND "current_batch_quantity" >= 0
    AND ("accepted_quantity" + "rejected_quantity") <= "received_quantity"
    AND "current_batch_quantity" <= "accepted_quantity"
  );

ALTER TABLE "inventory_batches"
  ADD CONSTRAINT "chk_inventory_batches_dates_valid"
  CHECK (
    "expiry_date" IS NULL
    OR "manufacturing_date" IS NULL
    OR "expiry_date" >= "manufacturing_date"
  );

ALTER TABLE "inventory_batches"
  ADD CONSTRAINT "chk_inventory_batches_release_requires_inspection"
  CHECK (
    "batch_status" <> 'RELEASED'
    OR ("inspection_status" IN ('PASSED', 'PARTIALLY_PASSED') AND "accepted_quantity" > 0)
  );

-- Block releasing an expired batch for sale
CREATE OR REPLACE FUNCTION "prevent_expired_batch_release"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."batch_status" = 'RELEASED'
     AND NEW."expiry_date" IS NOT NULL
     AND NEW."expiry_date" < CURRENT_DATE THEN
    RAISE EXCEPTION 'Expired inventory batch (%) cannot be released for sale.', NEW."batch_number";
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_inventory_batches_prevent_expired_release"
BEFORE INSERT OR UPDATE OF "batch_status", "expiry_date" ON "inventory_batches"
FOR EACH ROW
EXECUTE FUNCTION "prevent_expired_batch_release"();

-- Inventory inspection constraints
ALTER TABLE "inventory_inspections"
  ADD CONSTRAINT "chk_inventory_inspections_quantities_valid"
  CHECK (
    "received_quantity" > 0
    AND "accepted_quantity" >= 0
    AND "rejected_quantity" >= 0
    AND ("accepted_quantity" + "rejected_quantity") <= "received_quantity"
  );

ALTER TABLE "inventory_inspections"
  ADD CONSTRAINT "chk_inventory_inspections_failed_reason"
  CHECK (
    "inspection_status" <> 'FAILED'
    OR ("rejection_reason" IS NOT NULL AND length(btrim("rejection_reason")) > 0)
  );

-- Inventory balance constraints: non-negative and reserved <= on_hand
ALTER TABLE "inventory_balances"
  ADD CONSTRAINT "chk_inventory_balances_non_negative"
  CHECK ("on_hand_quantity" >= 0 AND "reserved_quantity" >= 0);

ALTER TABLE "inventory_balances"
  ADD CONSTRAINT "chk_inventory_balances_reserved_lte_on_hand"
  CHECK ("reserved_quantity" <= "on_hand_quantity");

-- Stock movement ledger constraints and immutability
ALTER TABLE "stock_movements"
  ADD CONSTRAINT "chk_stock_movements_non_zero"
  CHECK ("quantity_change" <> 0);

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "chk_stock_movements_math"
  CHECK (
    ("previous_quantity" IS NULL OR "previous_quantity" >= 0)
    AND ("resulting_quantity" IS NULL OR "resulting_quantity" >= 0)
    AND (
      "previous_quantity" IS NULL
      OR "resulting_quantity" IS NULL
      OR "resulting_quantity" = "previous_quantity" + "quantity_change"
    )
  );

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "chk_stock_movements_manual_reason"
  CHECK (
    "movement_type" <> 'MANUAL_ADJUSTMENT'
    OR ("reason" IS NOT NULL AND length(btrim("reason")) > 0 AND "performed_by_staff_id" IS NOT NULL)
  );

CREATE OR REPLACE FUNCTION "prevent_stock_movement_update"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Historical stock movement records are immutable and cannot be updated.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_stock_movements_immutable"
BEFORE UPDATE ON "stock_movements"
FOR EACH ROW
EXECUTE FUNCTION "prevent_stock_movement_update"();

-- Inventory reservation constraints and active-checkout deduplication
ALTER TABLE "inventory_reservations"
  ADD CONSTRAINT "chk_inventory_reservations_quantity_positive"
  CHECK ("reserved_quantity" > 0);

ALTER TABLE "inventory_reservations"
  ADD CONSTRAINT "chk_inventory_reservations_expiry_after_reserve"
  CHECK ("expires_at" > "reserved_at");

CREATE UNIQUE INDEX "uq_inventory_reservations_active_checkout"
  ON "inventory_reservations"("reference_type", "reference_id", "product_variant_id", "inventory_batch_id")
  WHERE "reservation_status" = 'ACTIVE';

-- Alert setting constraints
ALTER TABLE "inventory_alert_settings"
  ADD CONSTRAINT "chk_alert_settings_threshold_non_negative"
  CHECK ("low_stock_threshold" >= 0);

ALTER TABLE "inventory_alert_settings"
  ADD CONSTRAINT "chk_alert_settings_expiry_days_positive"
  CHECK (NOT (0 >= ANY("expiry_alert_days_before")));

-- FEFO allocation view (earliest expiry first, FIFO received_date fallback when expiry_date IS NULL)
CREATE OR REPLACE VIEW "v_fefo_available_batches" AS
SELECT
  b."id" AS "inventory_batch_id",
  b."product_variant_id",
  b."warehouse_id",
  b."batch_number",
  b."expiry_date",
  b."received_date",
  bal."on_hand_quantity",
  bal."reserved_quantity",
  (bal."on_hand_quantity" - bal."reserved_quantity") AS "available_quantity"
FROM "inventory_batches" b
INNER JOIN "inventory_balances" bal
  ON bal."inventory_batch_id" = b."id"
 AND bal."product_variant_id" = b."product_variant_id"
 AND bal."warehouse_id" = b."warehouse_id"
WHERE b."batch_status" = 'RELEASED'
  AND b."inspection_status" IN ('PASSED', 'PARTIALLY_PASSED')
  AND (b."expiry_date" IS NULL OR b."expiry_date" >= CURRENT_DATE)
  AND (bal."on_hand_quantity" - bal."reserved_quantity") > 0
ORDER BY
  b."expiry_date" ASC NULLS LAST,
  b."received_date" ASC;
