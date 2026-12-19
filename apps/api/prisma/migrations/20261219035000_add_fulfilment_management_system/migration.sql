-- CreateEnum
CREATE TYPE "FulfilmentExecutionType" AS ENUM ('HOME_DELIVERY', 'STORE_PICKUP');

-- CreateEnum
CREATE TYPE "FulfilmentLifecycleStatus" AS ENUM ('CREATED', 'SCHEDULED', 'PROCESSING', 'PACKED', 'READY_FOR_PICKUP', 'ASSIGNED', 'DISPATCHED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'PICKED_UP', 'DELIVERY_FAILED', 'RESCHEDULED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DeliverySlotReservationStatus" AS ENUM ('ACTIVE', 'RELEASED', 'EXPIRED', 'CONSUMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ServiceabilityStatus" AS ENUM ('SERVICEABLE', 'UNSERVICEABLE', 'RESTRICTED');

-- CreateEnum
CREATE TYPE "DeliveryAssignmentType" AS ENUM ('AUTOMATIC', 'MANUAL');

-- CreateEnum
CREATE TYPE "DeliveryAssignmentStatus" AS ENUM ('ASSIGNED', 'ACCEPTED', 'OUT_FOR_DELIVERY', 'COMPLETED', 'CANCELLED', 'REASSIGNED');

-- CreateEnum
CREATE TYPE "DeliveryAgentType" AS ENUM ('STAFF', 'EXTERNAL_PARTNER');

-- CreateEnum
CREATE TYPE "DeliveryAttemptStatus" AS ENUM ('ATTEMPTED', 'FAILED', 'RESCHEDULE_REQUIRED', 'SUCCEEDED');

-- CreateEnum
CREATE TYPE "DeliveryFailureReason" AS ENUM ('CUSTOMER_UNAVAILABLE', 'INCORRECT_ADDRESS', 'CUSTOMER_REFUSED', 'ACCESS_UNAVAILABLE', 'DELIVERY_PARTNER_ISSUE', 'OTHER');

-- CreateEnum
CREATE TYPE "DeliveryVerificationMethod" AS ENUM ('OTP', 'QR');

-- CreateEnum
CREATE TYPE "DeliveryVerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'EXPIRED', 'FAILED', 'INVALIDATED');

-- CreateEnum
CREATE TYPE "FulfilmentAuditEventType" AS ENUM ('FULFILMENT_CREATED', 'FULFILMENT_SCHEDULED', 'SLOT_RESERVED', 'SLOT_RELEASED', 'PRICING_CALCULATED', 'PRICING_ADJUSTED', 'WAREHOUSE_PREP_UPDATED', 'AGENT_ASSIGNED', 'AGENT_REASSIGNED', 'ASSIGNMENT_CANCELLED', 'DELIVERY_ATTEMPT_RECORDED', 'DELIVERY_FAILED', 'FULFILMENT_RESCHEDULED', 'VERIFICATION_ISSUED', 'VERIFICATION_FAILED', 'VERIFICATION_SUCCEEDED', 'SUNDAY_CUTOFF_OVERRIDDEN', 'CONFIG_UPDATED', 'MANUAL_OVERRIDE', 'SUPPORT_ESCALATED');

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "weight_grams" INTEGER;

-- CreateTable
CREATE TABLE "fulfilment_configurations" (
    "id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sunday_preorder_enabled" BOOLEAN NOT NULL DEFAULT false,
    "preorder_timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Kolkata',
    "preorder_cutoff_weekday" INTEGER,
    "preorder_cutoff_time" VARCHAR(8),
    "preorder_prep_offset_days" INTEGER NOT NULL DEFAULT 1,
    "sunday_operating_window" JSONB,
    "max_delivery_attempts" INTEGER NOT NULL DEFAULT 3,
    "allow_customer_reschedule" BOOLEAN NOT NULL DEFAULT true,
    "reschedule_policy" JSONB NOT NULL,
    "otp_expiry_minutes" INTEGER NOT NULL DEFAULT 30,
    "max_otp_attempts" INTEGER NOT NULL DEFAULT 5,
    "qr_expiry_minutes" INTEGER NOT NULL DEFAULT 120,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fulfilment_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_pricing_rules" (
    "id" UUID NOT NULL,
    "rule_name" VARCHAR(120) NOT NULL,
    "delivery_zone" VARCHAR(80) NOT NULL,
    "base_charge_paise" INTEGER NOT NULL,
    "base_distance_km" DECIMAL(8,2) NOT NULL,
    "additional_distance_km_step" DECIMAL(8,2) NOT NULL,
    "additional_distance_charge_paise" INTEGER NOT NULL,
    "base_weight_grams" INTEGER NOT NULL,
    "additional_weight_grams_step" INTEGER NOT NULL,
    "additional_weight_charge_paise" INTEGER NOT NULL,
    "min_charge_paise" INTEGER NOT NULL,
    "max_charge_paise" INTEGER NOT NULL,
    "distance_bands" JSONB,
    "weight_bands" JSONB,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_pricing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "serviceability_rules" (
    "id" UUID NOT NULL,
    "postal_code" VARCHAR(10) NOT NULL,
    "delivery_zone" VARCHAR(80) NOT NULL,
    "city" VARCHAR(100) NOT NULL,
    "state" VARCHAR(100) NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "supported_fulfilment_types" "FulfilmentExecutionType"[],
    "serviceability_status" "ServiceabilityStatus" NOT NULL DEFAULT 'SERVICEABLE',
    "distance_km" DECIMAL(8,2),
    "pricing_rule_id" UUID,
    "effective_from" TIMESTAMPTZ(6) NOT NULL,
    "effective_to" TIMESTAMPTZ(6),
    "blackout_dates" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "serviceability_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_slots" (
    "id" UUID NOT NULL,
    "fulfilment_type" "FulfilmentExecutionType" NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "delivery_zone" VARCHAR(80) NOT NULL,
    "service_area_label" VARCHAR(150) NOT NULL,
    "slot_date" DATE NOT NULL,
    "start_time" TIMESTAMPTZ(6) NOT NULL,
    "end_time" TIMESTAMPTZ(6) NOT NULL,
    "capacity" INTEGER NOT NULL,
    "booked_capacity" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_sunday_preorder_slot" BOOLEAN NOT NULL DEFAULT false,
    "is_blackout" BOOLEAN NOT NULL DEFAULT false,
    "blackout_reason" VARCHAR(255),
    "booking_cutoff_at" TIMESTAMPTZ(6),
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_agents" (
    "id" UUID NOT NULL,
    "agent_code" VARCHAR(64) NOT NULL,
    "agent_type" "DeliveryAgentType" NOT NULL,
    "staff_user_id" UUID,
    "external_partner_ref" VARCHAR(120),
    "full_name" VARCHAR(150) NOT NULL,
    "contact_phone" VARCHAR(20) NOT NULL,
    "supported_zones" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "supported_fulfilment_types" "FulfilmentExecutionType"[] DEFAULT ARRAY['HOME_DELIVERY']::"FulfilmentExecutionType"[],
    "warehouse_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "max_active_assignments" INTEGER NOT NULL DEFAULT 5,
    "current_active_assignments" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "delivery_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fulfilments" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "fulfilment_type" "FulfilmentExecutionType" NOT NULL,
    "status" "FulfilmentLifecycleStatus" NOT NULL DEFAULT 'CREATED',
    "warehouse_id" UUID NOT NULL,
    "order_address_id" UUID,
    "address_snapshot" JSONB,
    "pickup_location_snapshot" JSONB,
    "selected_slot_id" UUID,
    "slot_snapshot" JSONB,
    "delivery_instructions" TEXT,
    "scheduled_date" DATE,
    "scheduled_start_at" TIMESTAMPTZ(6),
    "scheduled_end_at" TIMESTAMPTZ(6),
    "delivery_charge_paise" INTEGER NOT NULL DEFAULT 0,
    "calculated_weight_grams" INTEGER,
    "calculated_distance_km" DECIMAL(8,2),
    "pricing_rule_id" UUID,
    "pricing_snapshot" JSONB,
    "is_sunday_preorder" BOOLEAN NOT NULL DEFAULT false,
    "target_sunday_date" DATE,
    "preorder_cutoff_override_reason" TEXT,
    "preorder_cutoff_overridden_by_user_id" UUID,
    "reschedule_count" INTEGER NOT NULL DEFAULT 0,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "escalation_support_ticket_id" UUID,
    "packed_at" TIMESTAMPTZ(6),
    "ready_for_pickup_at" TIMESTAMPTZ(6),
    "dispatched_at" TIMESTAMPTZ(6),
    "out_for_delivery_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fulfilments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fulfilment_status_history" (
    "id" UUID NOT NULL,
    "fulfilment_id" UUID NOT NULL,
    "previous_status" "FulfilmentLifecycleStatus",
    "new_status" "FulfilmentLifecycleStatus" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fulfilment_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_slot_reservations" (
    "id" UUID NOT NULL,
    "fulfilment_id" UUID NOT NULL,
    "slot_id" UUID NOT NULL,
    "status" "DeliverySlotReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMPTZ(6),
    "reserved_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" TIMESTAMPTZ(6),
    "consumed_at" TIMESTAMPTZ(6),

    CONSTRAINT "delivery_slot_reservations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_assignments" (
    "id" UUID NOT NULL,
    "fulfilment_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "assigned_staff_user_id" UUID,
    "assignment_type" "DeliveryAssignmentType" NOT NULL,
    "status" "DeliveryAssignmentStatus" NOT NULL DEFAULT 'ASSIGNED',
    "assigned_by_user_id" UUID,
    "assignment_reason" VARCHAR(500) NOT NULL,
    "reassigned_from_id" UUID,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),

    CONSTRAINT "delivery_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_attempts" (
    "id" UUID NOT NULL,
    "fulfilment_id" UUID NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "status" "DeliveryAttemptStatus" NOT NULL,
    "failure_reason" "DeliveryFailureReason",
    "agent_id" UUID,
    "actor_user_id" UUID,
    "operational_note" VARCHAR(500),
    "next_eligible_action" VARCHAR(120),
    "rescheduled_slot_id" UUID,
    "attempted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_verifications" (
    "id" UUID NOT NULL,
    "fulfilment_id" UUID NOT NULL,
    "method" "DeliveryVerificationMethod" NOT NULL,
    "code_hash" VARCHAR(128) NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "status" "DeliveryVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "failed_attempt_count" INTEGER NOT NULL DEFAULT 0,
    "max_failed_attempts" INTEGER NOT NULL DEFAULT 5,
    "verified_by_user_id" UUID,
    "verified_by_agent_id" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "invalidated_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fulfilment_audit_events" (
    "id" UUID NOT NULL,
    "fulfilment_id" UUID,
    "order_id" UUID,
    "event_type" "FulfilmentAuditEventType" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "correlation_id" VARCHAR(128),
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fulfilment_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fulfilment_configurations_is_active_idx" ON "fulfilment_configurations"("is_active");

-- CreateIndex
CREATE INDEX "delivery_pricing_rules_delivery_zone_is_active_effective_fr_idx" ON "delivery_pricing_rules"("delivery_zone", "is_active", "effective_from");

-- CreateIndex
CREATE INDEX "serviceability_rules_postal_code_is_active_idx" ON "serviceability_rules"("postal_code", "is_active");

-- CreateIndex
CREATE INDEX "serviceability_rules_delivery_zone_is_active_idx" ON "serviceability_rules"("delivery_zone", "is_active");

-- CreateIndex
CREATE INDEX "serviceability_rules_warehouse_id_idx" ON "serviceability_rules"("warehouse_id");

-- CreateIndex
CREATE INDEX "delivery_slots_fulfilment_type_delivery_zone_slot_date_is_a_idx" ON "delivery_slots"("fulfilment_type", "delivery_zone", "slot_date", "is_active");

-- CreateIndex
CREATE INDEX "delivery_slots_warehouse_id_slot_date_idx" ON "delivery_slots"("warehouse_id", "slot_date");

-- CreateIndex
CREATE INDEX "delivery_slots_is_sunday_preorder_slot_slot_date_idx" ON "delivery_slots"("is_sunday_preorder_slot", "slot_date");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_agents_agent_code_key" ON "delivery_agents"("agent_code");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_agents_staff_user_id_key" ON "delivery_agents"("staff_user_id");

-- CreateIndex
CREATE INDEX "delivery_agents_is_active_is_available_idx" ON "delivery_agents"("is_active", "is_available");

-- CreateIndex
CREATE INDEX "delivery_agents_warehouse_id_idx" ON "delivery_agents"("warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "fulfilments_order_id_key" ON "fulfilments"("order_id");

-- CreateIndex
CREATE INDEX "fulfilments_status_scheduled_date_idx" ON "fulfilments"("status", "scheduled_date");

-- CreateIndex
CREATE INDEX "fulfilments_fulfilment_type_status_idx" ON "fulfilments"("fulfilment_type", "status");

-- CreateIndex
CREATE INDEX "fulfilments_warehouse_id_status_idx" ON "fulfilments"("warehouse_id", "status");

-- CreateIndex
CREATE INDEX "fulfilments_is_sunday_preorder_target_sunday_date_idx" ON "fulfilments"("is_sunday_preorder", "target_sunday_date");

-- CreateIndex
CREATE INDEX "fulfilment_status_history_fulfilment_id_recorded_at_idx" ON "fulfilment_status_history"("fulfilment_id", "recorded_at");

-- CreateIndex
CREATE INDEX "delivery_slot_reservations_fulfilment_id_status_idx" ON "delivery_slot_reservations"("fulfilment_id", "status");

-- CreateIndex
CREATE INDEX "delivery_slot_reservations_slot_id_status_idx" ON "delivery_slot_reservations"("slot_id", "status");

-- CreateIndex
CREATE INDEX "delivery_slot_reservations_status_expires_at_idx" ON "delivery_slot_reservations"("status", "expires_at");

-- CreateIndex
CREATE INDEX "delivery_assignments_fulfilment_id_status_idx" ON "delivery_assignments"("fulfilment_id", "status");

-- CreateIndex
CREATE INDEX "delivery_assignments_agent_id_status_idx" ON "delivery_assignments"("agent_id", "status");

-- CreateIndex
CREATE INDEX "delivery_assignments_assigned_staff_user_id_status_idx" ON "delivery_assignments"("assigned_staff_user_id", "status");

-- CreateIndex
CREATE INDEX "delivery_attempts_fulfilment_id_attempted_at_idx" ON "delivery_attempts"("fulfilment_id", "attempted_at");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_attempts_fulfilment_id_attempt_number_key" ON "delivery_attempts"("fulfilment_id", "attempt_number");

-- CreateIndex
CREATE INDEX "delivery_verifications_fulfilment_id_method_status_idx" ON "delivery_verifications"("fulfilment_id", "method", "status");

-- CreateIndex
CREATE INDEX "delivery_verifications_code_hash_idx" ON "delivery_verifications"("code_hash");

-- CreateIndex
CREATE INDEX "fulfilment_audit_events_fulfilment_id_recorded_at_idx" ON "fulfilment_audit_events"("fulfilment_id", "recorded_at");

-- CreateIndex
CREATE INDEX "fulfilment_audit_events_order_id_recorded_at_idx" ON "fulfilment_audit_events"("order_id", "recorded_at");

-- CreateIndex
CREATE INDEX "fulfilment_audit_events_event_type_recorded_at_idx" ON "fulfilment_audit_events"("event_type", "recorded_at");

-- AddForeignKey
ALTER TABLE "fulfilment_configurations" ADD CONSTRAINT "fulfilment_configurations_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_pricing_rules" ADD CONSTRAINT "delivery_pricing_rules_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_pricing_rules" ADD CONSTRAINT "delivery_pricing_rules_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serviceability_rules" ADD CONSTRAINT "serviceability_rules_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serviceability_rules" ADD CONSTRAINT "serviceability_rules_pricing_rule_id_fkey" FOREIGN KEY ("pricing_rule_id") REFERENCES "delivery_pricing_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "serviceability_rules" ADD CONSTRAINT "serviceability_rules_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_slots" ADD CONSTRAINT "delivery_slots_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_slots" ADD CONSTRAINT "delivery_slots_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_slots" ADD CONSTRAINT "delivery_slots_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_agents" ADD CONSTRAINT "delivery_agents_staff_user_id_fkey" FOREIGN KEY ("staff_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_agents" ADD CONSTRAINT "delivery_agents_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilments" ADD CONSTRAINT "fulfilments_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilments" ADD CONSTRAINT "fulfilments_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilments" ADD CONSTRAINT "fulfilments_order_address_id_fkey" FOREIGN KEY ("order_address_id") REFERENCES "order_addresses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilments" ADD CONSTRAINT "fulfilments_selected_slot_id_fkey" FOREIGN KEY ("selected_slot_id") REFERENCES "delivery_slots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilments" ADD CONSTRAINT "fulfilments_pricing_rule_id_fkey" FOREIGN KEY ("pricing_rule_id") REFERENCES "delivery_pricing_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilments" ADD CONSTRAINT "fulfilments_preorder_cutoff_overridden_by_user_id_fkey" FOREIGN KEY ("preorder_cutoff_overridden_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilments" ADD CONSTRAINT "fulfilments_escalation_support_ticket_id_fkey" FOREIGN KEY ("escalation_support_ticket_id") REFERENCES "support_tickets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilment_status_history" ADD CONSTRAINT "fulfilment_status_history_fulfilment_id_fkey" FOREIGN KEY ("fulfilment_id") REFERENCES "fulfilments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilment_status_history" ADD CONSTRAINT "fulfilment_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_slot_reservations" ADD CONSTRAINT "delivery_slot_reservations_fulfilment_id_fkey" FOREIGN KEY ("fulfilment_id") REFERENCES "fulfilments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_slot_reservations" ADD CONSTRAINT "delivery_slot_reservations_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "delivery_slots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_assignments" ADD CONSTRAINT "delivery_assignments_fulfilment_id_fkey" FOREIGN KEY ("fulfilment_id") REFERENCES "fulfilments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_assignments" ADD CONSTRAINT "delivery_assignments_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "delivery_agents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_assignments" ADD CONSTRAINT "delivery_assignments_assigned_staff_user_id_fkey" FOREIGN KEY ("assigned_staff_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_assignments" ADD CONSTRAINT "delivery_assignments_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_fulfilment_id_fkey" FOREIGN KEY ("fulfilment_id") REFERENCES "fulfilments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "delivery_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_verifications" ADD CONSTRAINT "delivery_verifications_fulfilment_id_fkey" FOREIGN KEY ("fulfilment_id") REFERENCES "fulfilments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_verifications" ADD CONSTRAINT "delivery_verifications_verified_by_user_id_fkey" FOREIGN KEY ("verified_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_verifications" ADD CONSTRAINT "delivery_verifications_verified_by_agent_id_fkey" FOREIGN KEY ("verified_by_agent_id") REFERENCES "delivery_agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilment_audit_events" ADD CONSTRAINT "fulfilment_audit_events_fulfilment_id_fkey" FOREIGN KEY ("fulfilment_id") REFERENCES "fulfilments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilment_audit_events" ADD CONSTRAINT "fulfilment_audit_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fulfilment_audit_events" ADD CONSTRAINT "fulfilment_audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

