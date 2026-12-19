# Customer Support Database Schema (`apps/api/prisma/schema.prisma`)

Migrations:
- `20261218184056_add_support_ticket_system` (also paired with earlier `20261218184039` schema evolution)
- `20261218184500_add_support_ticket_constraints`

## Models Added

- **`SupportConfiguration`** (`support_configurations`): Single-active configurable support settings (`uq_support_configurations_single_active`), storing enabled ticket categories, `defaultPriority`, `allowCustomerPrioritySuggestion`, reopening rules (`allowReopenResolved`, `allowReopenClosed`, `reopenWindowDays`), attachment limits (`maxAttachmentSizeBytes`, `maxAttachmentsPerMessage`, `allowedAttachmentMimeTypes`), and priority/category `slaTargets`.
- **`SupportTicketNumberSequence`** (`support_ticket_number_sequences`): Transactionally incremented per `Asia/Kolkata` calendar year to issue unique `SUP-YYYY-000001` ticket numbers.
- **`SupportTicket`** (`support_tickets`): Linked optionally to `CustomerProfile`, `BusinessProfile`, guest verified order (`guestOrderId` + `guestOtpVerificationRef`), `CustomerOrder`, `Payment`, `Refund`, `Invoice`, and active assignee `User`. Tracks `status`, `priority`, `channel`, UTC SLA target timestamps (`slaFirstResponseTargetAt`, `slaResolutionTargetAt`), `firstResponseAt`, `resolvedAt`, `closedAt`, and `reopenedAt`.
- **`SupportMessage`** (`support_messages`): Conversation messages tagged with `senderType` (`CUSTOMER`, `STAFF`, `SYSTEM`) and `visibility` (`PUBLIC` or `INTERNAL`). Deletion is blocked by PostgreSQL trigger `trg_support_messages_no_delete`.
- **`SupportAttachment`** (`support_attachments`): Private MinIO storage metadata (`bucketName`, `storageObjectKey`, sanitized `originalFileName`, validated `mimeType`, `fileSizeBytes`, `sha256Checksum`, `malwareScanStatus`). Binary files are stored exclusively in MinIO (`kisan-support-private`), never inside PostgreSQL.
- **`SupportTicketStatusHistory`**, **`SupportTicketAssignmentHistory`**, and **`SupportAuditEvent`**: Strictly append-only audit and history tables protected by PL/pgSQL `fn_support_history_immutable()` triggers against `UPDATE` and `DELETE`.
