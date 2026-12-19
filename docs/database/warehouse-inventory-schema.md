# Supplier, Warehouse, Batch & Inventory Database Schema (`Task 8`)

## Overview

This schema implements procurement, central warehouse storage, Goods Receipt Notes (GRN), batch traceability, quality inspections, sellable inventory balances, an immutable stock movement ledger, temporary checkout reservations, alert thresholds, and First Expiry, First Out (FEFO) batch allocation for the single-company Indian natural foods platform.

## Models & Purpose

| Table (`@@map`)            | Model                   | Purpose                                                                                                                                                                                                                                    |
| -------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `suppliers`                | `Supplier`              | Internal procurement records (`MANUFACTURER`, `FARMER_OR_PRODUCER`, `DISTRIBUTOR`, `WHOLESALER`, `OTHER`) with unique `supplier_code` and optional validated `gstin`.                                                                      |
| `warehouses`               | `Warehouse`             | Physical storage sites (starting with Nashik central warehouse, extensible to additional warehouses without schema changes).                                                                                                               |
| `warehouse_locations`      | `WarehouseLocation`     | Storage sections, racks/shelves, and storage types (`AMBIENT`, `COOL_DRY`, `COLD_STORAGE`, `QUARANTINE`, `BULK_RACK`, `PACKAGING`) scoped to a `Warehouse`.                                                                                |
| `purchase_receipts`        | `PurchaseReceipt`       | Goods Receipt Notes (GRN) tracking incoming supplier deliveries (`grn_number`, `supplier_id`, `warehouse_id`, `received_by_staff_id`, `receipt_status`).                                                                                   |
| `purchase_receipt_items`   | `PurchaseReceiptItem`   | Line items per GRN in integer package quantities (`quantity_expected`, `quantity_received`, `quantity_accepted`, `quantity_rejected`, `unit_purchase_cost_paise`).                                                                         |
| `inventory_batches`        | `InventoryBatch`        | Batch/lot traceability linking `ProductVariant`, `Supplier`, `PurchaseReceiptItem`, `Warehouse`, and optional `WarehouseLocation`, with optional `manufacturing_date` / `expiry_date`, `batch_status`, and `inspection_status`.            |
| `inventory_inspections`    | `InventoryInspection`   | Historical quality/quantity/expiry/packaging/document inspection records performed by `StaffProfile`.                                                                                                                                      |
| `inventory_balances`       | `InventoryBalance`      | Current `on_hand_quantity` and `reserved_quantity` per `(product_variant_id, warehouse_id, inventory_batch_id)`.                                                                                                                           |
| `stock_movements`          | `StockMovement`         | Append-only ledger of signed integer stock changes (`RECEIPT`, `RELEASE_FROM_QUARANTINE`, `RESERVATION`, `RESERVATION_RELEASE`, `SALE`, `CANCELLATION`, `RETURN`, `DAMAGE`, `EXPIRY`, `MANUAL_ADJUSTMENT`, `TRANSFER_IN`, `TRANSFER_OUT`). |
| `inventory_reservations`   | `InventoryReservation`  | Time-bounded checkout/order stock reservations (`ACTIVE`, `COMMITTED`, `RELEASED`, `EXPIRED`, `CANCELLED`) with partial unique deduplication per active checkout operation.                                                                |
| `inventory_alert_settings` | `InventoryAlertSetting` | Per-variant low-stock thresholds, multiple expiry alert lead-time days (`expiry_alert_days_before`), and dashboard/external notification flags.                                                                                            |

## GRN, Inspection & Quarantine Workflow

1. Incoming goods arrive under a `PurchaseReceipt` (`DRAFT` -> `EXPECTED` -> `RECEIVED` / `INSPECTION_PENDING`) and `PurchaseReceiptItem` lines.
2. Each received lot creates an `InventoryBatch` defaulting to `batch_status = 'QUARANTINED'` and `inspection_status = 'PENDING'`.
3. Staff record one or more `InventoryInspection` records (`PACKAGING_CHECK`, `QUANTITY_CHECK`, `QUALITY_CHECK`, `EXPIRY_CHECK`, `DOCUMENT_CHECK`, `OTHER`).
4. Partial acceptance is supported: `accepted_quantity + rejected_quantity <= received_quantity`. Rejected units remain unsellable (`REJECTED`), while accepted non-expired units can transition to `RELEASED` (`RELEASE_FROM_QUARANTINE` ledger entry + `InventoryBalance` update).
5. Database constraints and trigger `trg_inventory_batches_prevent_expired_release` block releasing batches that are `PENDING`/`FAILED` inspection, have `accepted_quantity = 0`, or have `expiry_date < CURRENT_DATE`.

## FEFO Allocation Logic & View

Sellable batch allocation uses `v_fefo_available_batches`:

- **Eligibility:** `batch_status = 'RELEASED'`, `inspection_status IN ('PASSED', 'PARTIALLY_PASSED')`, `(expiry_date IS NULL OR expiry_date >= CURRENT_DATE)`, and `(on_hand_quantity - reserved_quantity) > 0`.
- **Ordering:** `ORDER BY expiry_date ASC NULLS LAST, received_date ASC`.
  - Perishable items (e.g., cold-pressed oils, A2 cow ghee) allocate earliest expiry date first (**FEFO**).
  - Non-expiring mineral/natural items (`expiry_date IS NULL`, e.g., Himalayan pink salt) automatically fall back to earliest `received_date` (**FIFO**).
- Quarantined, rejected, on-hold, depleted, and expired batches are excluded.

## Inventory Balance, Stock Movement Ledger & Reservations

- **Available Quantity:** `available_quantity = on_hand_quantity - reserved_quantity`.
- **Non-Negative & Bounds:** PostgreSQL `CHECK` constraints enforce `on_hand_quantity >= 0`, `reserved_quantity >= 0`, and `reserved_quantity <= on_hand_quantity`.
- **Ledger Immutability:** Trigger `trg_stock_movements_immutable` blocks `UPDATE` statements on `stock_movements` so historical movements cannot be silently overwritten. `MANUAL_ADJUSTMENT` entries require a non-empty `reason` and `performed_by_staff_id`.
- **Reservation Deduplication:** Partial unique index `uq_inventory_reservations_active_checkout` prevents duplicate `ACTIVE` reservations for the same `(reference_type, reference_id, product_variant_id, inventory_batch_id)` while preserving historical `RELEASED`/`COMMITTED`/`EXPIRED`/`CANCELLED` rows.

## Key Relationships

- `Supplier` → `PurchaseReceipt`, `InventoryBatch` (`ON DELETE Restrict`)
- `Warehouse` → `WarehouseLocation`, `PurchaseReceipt`, `InventoryBatch`, `InventoryBalance`, `StockMovement`, `InventoryReservation` (`ON DELETE Restrict`)
- `WarehouseLocation` → `InventoryBatch` via composite `(warehouse_location_id, warehouse_id)` foreign key guaranteeing location belongs to the same warehouse
- `StaffProfile` (Task 6) → `PurchaseReceipt.receivedBy`, `InventoryInspection.inspectedBy`, `StockMovement.performedBy`
- `ProductVariant` (Task 7) → `PurchaseReceiptItem`, `InventoryBatch`, `InventoryBalance`, `StockMovement`, `InventoryReservation`, `InventoryAlertSetting`

## Key Indexes & PostgreSQL Constraints

- **Unique Indexes:** `suppliers.supplier_code`, `suppliers.gstin`, `warehouses.warehouse_code`, `warehouse_locations(warehouse_id, location_code)`, `warehouse_locations(id, warehouse_id)`, `purchase_receipts.grn_number`, `inventory_batches(product_variant_id, supplier_id, batch_number)`, `inventory_balances(product_variant_id, warehouse_id, inventory_batch_id)`, `inventory_alert_settings.product_variant_id`, partial unique `uq_inventory_reservations_active_checkout`.
- **FEFO & Query Indexes:** `inventory_batches(product_variant_id, batch_status, inspection_status, expiry_date, received_date)`, `inventory_batches(expiry_date)`, `inventory_batches(batch_number)`, `stock_movements(product_variant_id, warehouse_id, created_at)`, `inventory_reservations(reservation_status, expires_at)`.
- **PostgreSQL `CHECK` Constraints & Triggers:**
  - Supplier GSTIN format check
  - Non-negative quantities and `accepted + rejected <= received` on `purchase_receipt_items`, `inventory_batches`, `inventory_inspections`
  - `expiry_date >= manufacturing_date` when both present
  - `chk_inventory_batches_release_requires_inspection` + `trg_inventory_batches_prevent_expired_release`
  - `chk_inventory_balances_non_negative` & `chk_inventory_balances_reserved_lte_on_hand`
  - `chk_stock_movements_non_zero`, `chk_stock_movements_math`, `chk_stock_movements_manual_reason` + `trg_stock_movements_immutable`
  - `chk_inventory_reservations_quantity_positive`, `chk_inventory_reservations_expiry_after_reserve`
  - `chk_alert_settings_threshold_non_negative`, `chk_alert_settings_expiry_days_positive`

## Migration Instructions

```bash
pnpm db:validate
pnpm db:generate
pnpm db:migrate:dev
pnpm db:migrate:status
```
