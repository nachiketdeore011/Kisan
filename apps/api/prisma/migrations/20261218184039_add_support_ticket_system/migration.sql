-- CreateEnum
CREATE TYPE "SupportTicketPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_CUSTOMER', 'WAITING_FOR_INTERNAL_TEAM', 'RESOLVED', 'CLOSED', 'REOPENED');

-- CreateEnum
CREATE TYPE "SupportChannel" AS ENUM ('WEBSITE', 'EMAIL', 'WHATSAPP', 'PHONE', 'ADMIN_CREATED');

-- CreateEnum
CREATE TYPE "SupportMessageSenderType" AS ENUM ('CUSTOMER', 'STAFF', 'SYSTEM');

-- CreateEnum
CREATE TYPE "SupportMessageVisibility" AS ENUM ('PUBLIC', 'INTERNAL');

-- CreateEnum
CREATE TYPE "SupportAuditEventType" AS ENUM ('TICKET_CREATED', 'TICKET_ASSIGNED', 'TICKET_STATUS_CHANGED', 'TICKET_PRIORITY_CHANGED', 'MESSAGE_POSTED', 'INTERNAL_NOTE_ADDED', 'ATTACHMENT_UPLOADED', 'ATTACHMENT_DOWNLOADED', 'TICKET_RESOLVED', 'TICKET_REOPENED', 'TICKET_CLOSED', 'CONFIGURATION_UPDATED', 'SLA_OVERDUE_DETECTED');

-- CreateTable
CREATE TABLE "support_configurations" (
    "id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "enabled_categories" JSONB NOT NULL,
    "default_priority" "SupportTicketPriority" NOT NULL DEFAULT 'NORMAL',
    "allow_customer_priority_suggestion" BOOLEAN NOT NULL DEFAULT true,
    "allow_reopen_resolved" BOOLEAN NOT NULL DEFAULT true,
    "allow_reopen_closed" BOOLEAN NOT NULL DEFAULT false,
    "reopen_window_days" INTEGER NOT NULL DEFAULT 7,
    "max_attachment_size_bytes" INTEGER NOT NULL DEFAULT 5242880,
    "max_attachments_per_message" INTEGER NOT NULL DEFAULT 5,
    "allowed_attachment_mime_types" JSONB NOT NULL,
    "sla_targets" JSONB NOT NULL,
    "created_by_user_id" UUID,
    "updated_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_ticket_number_sequences" (
    "id" UUID NOT NULL,
    "ticket_year" INTEGER NOT NULL,
    "last_allocated_sequence" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_ticket_number_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_tickets" (
    "id" UUID NOT NULL,
    "ticket_number" VARCHAR(32) NOT NULL,
    "customer_id" UUID,
    "business_profile_id" UUID,
    "guest_order_id" UUID,
    "guest_mobile_number" VARCHAR(20),
    "guest_otp_verification_ref" VARCHAR(128),
    "subject" VARCHAR(200) NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "priority" "SupportTicketPriority" NOT NULL DEFAULT 'NORMAL',
    "customer_suggested_priority" "SupportTicketPriority",
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
    "channel" "SupportChannel" NOT NULL DEFAULT 'WEBSITE',
    "order_id" UUID,
    "payment_id" UUID,
    "refund_id" UUID,
    "invoice_id" UUID,
    "assigned_staff_user_id" UUID,
    "sla_first_response_target_at" TIMESTAMPTZ(6),
    "sla_resolution_target_at" TIMESTAMPTZ(6),
    "is_escalated" BOOLEAN NOT NULL DEFAULT false,
    "escalated_at" TIMESTAMPTZ(6),
    "first_response_at" TIMESTAMPTZ(6),
    "last_activity_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),
    "resolved_by_user_id" UUID,
    "resolution_summary" VARCHAR(1000),
    "closed_at" TIMESTAMPTZ(6),
    "reopened_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "support_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_messages" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "sender_user_id" UUID,
    "sender_type" "SupportMessageSenderType" NOT NULL,
    "visibility" "SupportMessageVisibility" NOT NULL DEFAULT 'PUBLIC',
    "content" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "edited_at" TIMESTAMPTZ(6),
    "edited_by_user_id" UUID,
    "edit_audit_metadata" JSONB,

    CONSTRAINT "support_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_attachments" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "bucket_name" VARCHAR(120) NOT NULL,
    "storage_object_key" VARCHAR(512) NOT NULL,
    "original_file_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "file_size_bytes" INTEGER NOT NULL,
    "sha256_checksum" VARCHAR(64) NOT NULL,
    "malware_scan_status" VARCHAR(32) NOT NULL DEFAULT 'CLEAN',
    "uploaded_by_user_id" UUID,
    "uploaded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_ticket_status_history" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "previous_status" "SupportTicketStatus",
    "new_status" "SupportTicketStatus" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_ticket_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_ticket_assignment_history" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "previous_assignee_user_id" UUID,
    "new_assignee_user_id" UUID,
    "assigned_by_user_id" UUID,
    "reason" VARCHAR(500),
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_ticket_assignment_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "support_audit_events" (
    "id" UUID NOT NULL,
    "ticket_id" UUID,
    "customer_id" UUID,
    "event_type" "SupportAuditEventType" NOT NULL,
    "actor_type" "OrderStatusActorType" NOT NULL,
    "actor_user_id" UUID,
    "reason" VARCHAR(500),
    "correlation_id" VARCHAR(128),
    "metadata" JSONB,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "support_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_ticket_number_sequences_ticket_year_key" ON "support_ticket_number_sequences"("ticket_year");

-- CreateIndex
CREATE UNIQUE INDEX "support_tickets_ticket_number_key" ON "support_tickets"("ticket_number");

-- CreateIndex
CREATE INDEX "support_tickets_customer_id_created_at_idx" ON "support_tickets"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "support_tickets_guest_order_id_created_at_idx" ON "support_tickets"("guest_order_id", "created_at");

-- CreateIndex
CREATE INDEX "support_tickets_status_priority_created_at_idx" ON "support_tickets"("status", "priority", "created_at");

-- CreateIndex
CREATE INDEX "support_tickets_category_status_idx" ON "support_tickets"("category", "status");

-- CreateIndex
CREATE INDEX "support_tickets_assigned_staff_user_id_status_idx" ON "support_tickets"("assigned_staff_user_id", "status");

-- CreateIndex
CREATE INDEX "support_tickets_sla_first_response_target_at_idx" ON "support_tickets"("sla_first_response_target_at");

-- CreateIndex
CREATE INDEX "support_tickets_sla_resolution_target_at_idx" ON "support_tickets"("sla_resolution_target_at");

-- CreateIndex
CREATE INDEX "support_tickets_order_id_idx" ON "support_tickets"("order_id");

-- CreateIndex
CREATE INDEX "support_messages_ticket_id_visibility_created_at_idx" ON "support_messages"("ticket_id", "visibility", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "support_attachments_storage_object_key_key" ON "support_attachments"("storage_object_key");

-- CreateIndex
CREATE INDEX "support_attachments_ticket_id_uploaded_at_idx" ON "support_attachments"("ticket_id", "uploaded_at");

-- CreateIndex
CREATE INDEX "support_attachments_message_id_idx" ON "support_attachments"("message_id");

-- CreateIndex
CREATE INDEX "support_ticket_status_history_ticket_id_recorded_at_idx" ON "support_ticket_status_history"("ticket_id", "recorded_at");

-- CreateIndex
CREATE INDEX "support_ticket_assignment_history_ticket_id_recorded_at_idx" ON "support_ticket_assignment_history"("ticket_id", "recorded_at");

-- CreateIndex
CREATE INDEX "support_audit_events_ticket_id_recorded_at_idx" ON "support_audit_events"("ticket_id", "recorded_at");

-- CreateIndex
CREATE INDEX "support_audit_events_customer_id_recorded_at_idx" ON "support_audit_events"("customer_id", "recorded_at");

-- AddForeignKey
ALTER TABLE "support_configurations" ADD CONSTRAINT "support_configurations_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_configurations" ADD CONSTRAINT "support_configurations_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "customer_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refunds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_assigned_staff_user_id_fkey" FOREIGN KEY ("assigned_staff_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_sender_user_id_fkey" FOREIGN KEY ("sender_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_edited_by_user_id_fkey" FOREIGN KEY ("edited_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "support_messages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_attachments" ADD CONSTRAINT "support_attachments_uploaded_by_user_id_fkey" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_status_history" ADD CONSTRAINT "support_ticket_status_history_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_status_history" ADD CONSTRAINT "support_ticket_status_history_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_assignment_history" ADD CONSTRAINT "support_ticket_assignment_history_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_assignment_history" ADD CONSTRAINT "support_ticket_assignment_history_previous_assignee_user_i_fkey" FOREIGN KEY ("previous_assignee_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_assignment_history" ADD CONSTRAINT "support_ticket_assignment_history_new_assignee_user_id_fkey" FOREIGN KEY ("new_assignee_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_ticket_assignment_history" ADD CONSTRAINT "support_ticket_assignment_history_assigned_by_user_id_fkey" FOREIGN KEY ("assigned_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_audit_events" ADD CONSTRAINT "support_audit_events_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_audit_events" ADD CONSTRAINT "support_audit_events_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_audit_events" ADD CONSTRAINT "support_audit_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
