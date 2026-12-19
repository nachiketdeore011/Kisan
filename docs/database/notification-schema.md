# Notification Database Schema (`apps/api/prisma/schema.prisma`)

Migration: `20261218182520_add_notification_system`

## Models Added

- **`NotificationTemplate`** (`notification_templates`): Reusable, category-tagged notification templates with `isSensitive` flag and audit fields (`createdByUserId`, `updatedByUserId`).
- **`NotificationPreference`** (`notification_preferences`): Per-customer (`customerId @unique`) separation of transactional channel preferences (`transactionalInAppEnabled`, `transactionalSmsEnabled`, `transactionalEmailEnabled`, `transactionalWhatsappEnabled`) from optional marketing consent (`marketingConsentGranted`, `marketingSmsEnabled`, `marketingEmailEnabled`, `marketingWhatsappEnabled`, `marketingConsentLocked`, `lastConsentSource`, `lastConsentUpdatedByUserId`, `lastConsentUpdatedAt`).
- **`Notification`** (`notifications`): Customer and operational notification log with masked recipient, safe customer summary (`customerSafeMessage`), `containsSensitiveData` flag, `deliveryStatus`, `retryCount`/`maxRetries`, redacted provider metadata (`providerMetadataRedacted`), `isRead`/`readAt`, and retry audit fields.
- **`NotificationDeliveryAttempt`** (`notification_delivery_attempts`): Append-only delivery attempt log keyed by `(notificationId, attemptNumber)`.
- **`NotificationAuditEvent`** (`notification_audit_events`): Append-only audit events for preference changes, marketing consent grants/withdrawals, read events, administrative retries, deliveries, and template changes.

## Integrity Constraints & Triggers

- `chk_notifications_valid`: Enforces non-negative `retry_count`, positive `max_retries`, and `(is_read = false AND read_at IS NULL) OR (is_read = true AND read_at IS NOT NULL)`.
- `trg_notification_delivery_attempts_immutable` & `trg_notification_audit_events_immutable`: Prevent `UPDATE` and `DELETE` on delivery history and audit logs.
