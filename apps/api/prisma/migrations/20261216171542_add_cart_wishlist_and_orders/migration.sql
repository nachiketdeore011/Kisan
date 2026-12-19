-- CreateEnum
CREATE TYPE "CartStatus" AS ENUM ('ACTIVE', 'CONVERTED', 'ABANDONED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "GuestOtpVerificationStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'VERIFIED', 'FAILED');

-- CreateEnum
CREATE TYPE "OrderType" AS ENUM ('DAILY', 'SUNDAY_PREORDER');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'PROCESSING', 'PACKED', 'READY_FOR_PICKUP', 'DISPATCHED', 'DELIVERED', 'COMPLETED', 'CANCELLED', 'FAILED');

-- CreateEnum
CREATE TYPE "OrderAddressType" AS ENUM ('HOME_DELIVERY', 'OFFICE', 'SHIPPING', 'BILLING', 'OTHER');

-- CreateEnum
CREATE TYPE "OrderStatusActorType" AS ENUM ('CUSTOMER', 'GUEST', 'STAFF', 'SYSTEM', 'PAYMENT_GATEWAY');

-- CreateEnum
CREATE TYPE "FulfilmentType" AS ENUM ('HOME_DELIVERY', 'COMPANY_PICKUP');

-- CreateEnum
CREATE TYPE "OrderFulfilmentStatus" AS ENUM ('PENDING', 'SCHEDULED', 'PACKING', 'READY_FOR_PICKUP', 'OUT_FOR_DELIVERY', 'DELIVERED', 'PICKED_UP', 'CANCELLED');

-- AlterTable
ALTER TABLE "inventory_reservations" ADD COLUMN     "customer_order_id" UUID;

-- CreateTable
CREATE TABLE "carts" (
    "id" UUID NOT NULL,
    "customer_id" UUID,
    "guest_token_hash" VARCHAR(128),
    "status" "CartStatus" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "carts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cart_items" (
    "id" UUID NOT NULL,
    "cart_id" UUID NOT NULL,
    "product_variant_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "cart_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wishlists" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL DEFAULT 'Saved Items',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "wishlists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wishlist_items" (
    "id" UUID NOT NULL,
    "wishlist_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wishlist_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_orders" (
    "id" UUID NOT NULL,
    "order_number" VARCHAR(40) NOT NULL,
    "idempotency_key" VARCHAR(128),
    "source_cart_id" UUID,
    "customer_id" UUID,
    "guest_name" VARCHAR(150),
    "guest_mobile_number" VARCHAR(20),
    "guest_email" VARCHAR(255),
    "guest_otp_verification_status" "GuestOtpVerificationStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
    "guest_otp_verified_at" TIMESTAMPTZ(6),
    "guest_otp_verification_ref" VARCHAR(128),
    "order_type" "OrderType" NOT NULL DEFAULT 'DAILY',
    "order_status" "OrderStatus" NOT NULL DEFAULT 'PENDING_PAYMENT',
    "business_timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    "target_sunday_date" DATE,
    "preorder_cutoff_at" TIMESTAMPTZ(6),
    "preorder_created_at" TIMESTAMPTZ(6),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'INR',
    "product_subtotal_paise" INTEGER NOT NULL,
    "discount_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "tax_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "packaging_fee_paise" INTEGER NOT NULL DEFAULT 0,
    "delivery_fee_paise" INTEGER NOT NULL DEFAULT 0,
    "total_payable_paise" INTEGER NOT NULL,
    "customer_note" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "confirmed_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),

    CONSTRAINT "customer_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_items" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_variant_id" UUID,
    "sku_snapshot" VARCHAR(64) NOT NULL,
    "product_name_snapshot" VARCHAR(200) NOT NULL,
    "variant_name_snapshot" VARCHAR(120) NOT NULL,
    "package_size_snapshot" VARCHAR(64) NOT NULL,
    "unit_selling_price_paise" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "line_subtotal_paise" INTEGER NOT NULL,
    "discount_allocation_paise" INTEGER NOT NULL DEFAULT 0,
    "tax_amount_paise" INTEGER NOT NULL DEFAULT 0,
    "final_line_total_paise" INTEGER NOT NULL,
    "product_snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_addresses" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "recipient_name" VARCHAR(150) NOT NULL,
    "mobile_number" VARCHAR(20) NOT NULL,
    "address_line_1" VARCHAR(255) NOT NULL,
    "address_line_2" VARCHAR(255),
    "landmark" VARCHAR(150),
    "city" VARCHAR(100) NOT NULL,
    "state" VARCHAR(100) NOT NULL,
    "pin_code" VARCHAR(10) NOT NULL,
    "country" VARCHAR(2) NOT NULL DEFAULT 'IN',
    "address_type" "OrderAddressType" NOT NULL DEFAULT 'HOME_DELIVERY',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_status_history" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "previous_status" "OrderStatus",
    "new_status" "OrderStatus" NOT NULL,
    "status_reason" TEXT,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "is_customer_visible" BOOLEAN NOT NULL DEFAULT true,
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "order_fulfilments" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "fulfilment_type" "FulfilmentType" NOT NULL,
    "fulfilment_status" "OrderFulfilmentStatus" NOT NULL DEFAULT 'PENDING',
    "requested_fulfilment_date" DATE,
    "delivery_slot_ref" VARCHAR(80),
    "pickup_warehouse_id" UUID,
    "pickup_location_snapshot" JSONB,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "order_fulfilments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "carts_guest_token_hash_key" ON "carts"("guest_token_hash");

-- CreateIndex
CREATE INDEX "carts_customer_id_status_idx" ON "carts"("customer_id", "status");

-- CreateIndex
CREATE INDEX "carts_status_idx" ON "carts"("status");

-- CreateIndex
CREATE INDEX "carts_expires_at_idx" ON "carts"("expires_at");

-- CreateIndex
CREATE INDEX "cart_items_product_variant_id_idx" ON "cart_items"("product_variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "cart_items_cart_id_product_variant_id_key" ON "cart_items"("cart_id", "product_variant_id");

-- CreateIndex
CREATE INDEX "wishlists_customer_id_idx" ON "wishlists"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "wishlists_customer_id_name_key" ON "wishlists"("customer_id", "name");

-- CreateIndex
CREATE INDEX "wishlist_items_product_id_idx" ON "wishlist_items"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "wishlist_items_wishlist_id_product_id_key" ON "wishlist_items"("wishlist_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_orders_order_number_key" ON "customer_orders"("order_number");

-- CreateIndex
CREATE UNIQUE INDEX "customer_orders_idempotency_key_key" ON "customer_orders"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "customer_orders_source_cart_id_key" ON "customer_orders"("source_cart_id");

-- CreateIndex
CREATE INDEX "customer_orders_customer_id_created_at_idx" ON "customer_orders"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "customer_orders_guest_mobile_number_created_at_idx" ON "customer_orders"("guest_mobile_number", "created_at");

-- CreateIndex
CREATE INDEX "customer_orders_order_status_created_at_idx" ON "customer_orders"("order_status", "created_at");

-- CreateIndex
CREATE INDEX "customer_orders_order_type_target_sunday_date_idx" ON "customer_orders"("order_type", "target_sunday_date");

-- CreateIndex
CREATE INDEX "customer_orders_created_at_idx" ON "customer_orders"("created_at");

-- CreateIndex
CREATE INDEX "order_items_order_id_idx" ON "order_items"("order_id");

-- CreateIndex
CREATE INDEX "order_items_product_variant_id_idx" ON "order_items"("product_variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_addresses_order_id_key" ON "order_addresses"("order_id");

-- CreateIndex
CREATE INDEX "order_status_history_order_id_recorded_at_idx" ON "order_status_history"("order_id", "recorded_at");

-- CreateIndex
CREATE INDEX "order_status_history_order_id_is_customer_visible_recorded__idx" ON "order_status_history"("order_id", "is_customer_visible", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "order_fulfilments_order_id_key" ON "order_fulfilments"("order_id");

-- CreateIndex
CREATE INDEX "order_fulfilments_fulfilment_type_fulfilment_status_idx" ON "order_fulfilments"("fulfilment_type", "fulfilment_status");

-- CreateIndex
CREATE INDEX "order_fulfilments_requested_fulfilment_date_idx" ON "order_fulfilments"("requested_fulfilment_date");

-- CreateIndex
CREATE INDEX "order_fulfilments_pickup_warehouse_id_idx" ON "order_fulfilments"("pickup_warehouse_id");

-- CreateIndex
CREATE INDEX "inventory_reservations_customer_order_id_idx" ON "inventory_reservations"("customer_order_id");

-- AddForeignKey
ALTER TABLE "inventory_reservations" ADD CONSTRAINT "inventory_reservations_customer_order_id_fkey" FOREIGN KEY ("customer_order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "carts" ADD CONSTRAINT "carts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_cart_id_fkey" FOREIGN KEY ("cart_id") REFERENCES "carts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wishlists" ADD CONSTRAINT "wishlists_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wishlist_items" ADD CONSTRAINT "wishlist_items_wishlist_id_fkey" FOREIGN KEY ("wishlist_id") REFERENCES "wishlists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wishlist_items" ADD CONSTRAINT "wishlist_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_orders" ADD CONSTRAINT "customer_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_orders" ADD CONSTRAINT "customer_orders_source_cart_id_fkey" FOREIGN KEY ("source_cart_id") REFERENCES "carts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_product_variant_id_fkey" FOREIGN KEY ("product_variant_id") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_addresses" ADD CONSTRAINT "order_addresses_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_fulfilments" ADD CONSTRAINT "order_fulfilments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_fulfilments" ADD CONSTRAINT "order_fulfilments_pickup_warehouse_id_fkey" FOREIGN KEY ("pickup_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Cart ownership, expiry, and single-active-cart constraints
ALTER TABLE "carts"
  ADD CONSTRAINT "chk_carts_owner_exclusive"
  CHECK (
    ("customer_id" IS NOT NULL AND "guest_token_hash" IS NULL)
    OR ("customer_id" IS NULL AND "guest_token_hash" IS NOT NULL)
  );

ALTER TABLE "carts"
  ADD CONSTRAINT "chk_carts_guest_requires_expiry"
  CHECK (
    "guest_token_hash" IS NULL
    OR ("expires_at" IS NOT NULL AND "expires_at" > "created_at")
  );

CREATE UNIQUE INDEX "uq_carts_active_customer"
  ON "carts"("customer_id")
  WHERE "customer_id" IS NOT NULL AND "status" = 'ACTIVE';

-- Cart item quantity limits
ALTER TABLE "cart_items"
  ADD CONSTRAINT "chk_cart_items_quantity_bounds"
  CHECK ("quantity" > 0 AND "quantity" <= 100);

-- Customer order ownership, currency, integer-paise totals, and Sunday preorder constraints
ALTER TABLE "customer_orders"
  ADD CONSTRAINT "chk_customer_orders_owner_present"
  CHECK (
    "customer_id" IS NOT NULL
    OR ("guest_name" IS NOT NULL AND "guest_mobile_number" IS NOT NULL)
  );

ALTER TABLE "customer_orders"
  ADD CONSTRAINT "chk_customer_orders_currency_inr"
  CHECK ("currency" = 'INR');

ALTER TABLE "customer_orders"
  ADD CONSTRAINT "chk_customer_orders_amounts_non_negative"
  CHECK (
    "product_subtotal_paise" > 0
    AND "discount_amount_paise" >= 0
    AND "tax_amount_paise" >= 0
    AND "packaging_fee_paise" >= 0
    AND "delivery_fee_paise" >= 0
    AND "total_payable_paise" >= 0
  );

ALTER TABLE "customer_orders"
  ADD CONSTRAINT "chk_customer_orders_total_equation"
  CHECK (
    "total_payable_paise" = (
      "product_subtotal_paise"
      - "discount_amount_paise"
      + "tax_amount_paise"
      + "packaging_fee_paise"
      + "delivery_fee_paise"
    )
  );

ALTER TABLE "customer_orders"
  ADD CONSTRAINT "chk_customer_orders_sunday_preorder_fields"
  CHECK (
    "order_type" <> 'SUNDAY_PREORDER'
    OR (
      "target_sunday_date" IS NOT NULL
      AND "preorder_cutoff_at" IS NOT NULL
      AND "preorder_created_at" IS NOT NULL
    )
  );

-- Order item quantity and integer-paise financial invariants
ALTER TABLE "order_items"
  ADD CONSTRAINT "chk_order_items_quantity_positive"
  CHECK ("quantity" > 0);

ALTER TABLE "order_items"
  ADD CONSTRAINT "chk_order_items_money_valid"
  CHECK (
    "unit_selling_price_paise" > 0
    AND "line_subtotal_paise" = ("unit_selling_price_paise" * "quantity")
    AND "discount_allocation_paise" >= 0
    AND "tax_amount_paise" >= 0
    AND "final_line_total_paise" >= 0
    AND "final_line_total_paise" = ("line_subtotal_paise" - "discount_allocation_paise" + "tax_amount_paise")
  );

-- Order status history transition & immutability
ALTER TABLE "order_status_history"
  ADD CONSTRAINT "chk_order_status_history_transition"
  CHECK ("previous_status" IS NULL OR "previous_status" <> "new_status");

CREATE OR REPLACE FUNCTION "prevent_historical_order_record_update"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Historical order records in table % are immutable and cannot be updated.', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "trg_order_items_immutable"
BEFORE UPDATE ON "order_items"
FOR EACH ROW
EXECUTE FUNCTION "prevent_historical_order_record_update"();

CREATE TRIGGER "trg_order_addresses_immutable"
BEFORE UPDATE ON "order_addresses"
FOR EACH ROW
EXECUTE FUNCTION "prevent_historical_order_record_update"();

CREATE TRIGGER "trg_order_status_history_immutable"
BEFORE UPDATE ON "order_status_history"
FOR EACH ROW
EXECUTE FUNCTION "prevent_historical_order_record_update"();

-- Order fulfilment pickup check
ALTER TABLE "order_fulfilments"
  ADD CONSTRAINT "chk_order_fulfilments_pickup_info"
  CHECK (
    "fulfilment_type" <> 'COMPANY_PICKUP'
    OR ("pickup_warehouse_id" IS NOT NULL OR "pickup_location_snapshot" IS NOT NULL)
  );
