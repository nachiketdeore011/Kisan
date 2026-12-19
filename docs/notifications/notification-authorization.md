# Notification Authorization & Preference Security (Task 15)

## Permissions (`Permission` table)

- `notifications.read` — View/list administrative notification records within permitted category scope.
- `notifications.retry` — Enqueue BullMQ retry jobs for `FAILED` notifications (`retryCount < maxRetries`).
- `notifications.templates.read` — View notification templates.
- `notifications.templates.manage` — Create and update notification templates.

Role display names alone never bypass database-backed `RolePermission` verification.

## Endpoints (`/api/v1`)

| Method | Path | Access Control | Unauthorized / Concealment |
|---|---|---|---|
| `GET` | `/me/notification-preferences` | Authenticated `CUSTOMER` (own account only) | Staff/Guest: `403 NOTIFICATION_PERMISSION_DENIED`; foreign `customerId`: `404 NOTIFICATION_PREFERENCES_NOT_FOUND` |
| `PATCH` | `/me/notification-preferences` | Authenticated `CUSTOMER` (own account only) | Staff/Guest or foreign `customerId`: `403 NOTIFICATION_PERMISSION_DENIED`; disallowed consent: `403 NOTIFICATION_CONSENT_UPDATE_DENIED` |
| `GET` | `/me/notifications` | Authenticated `CUSTOMER` (own inbox; empty returns `200 []`) | Staff/Guest: `403 NOTIFICATION_PERMISSION_DENIED`; foreign target param: `404 NOTIFICATION_NOT_FOUND` |
| `GET` | `/me/notifications/:notificationId` | Owning `CUSTOMER` only | Staff/Guest: `403`; foreign/missing: `404 NOTIFICATION_NOT_FOUND` |
| `PATCH` | `/me/notifications/:notificationId/read` | Owning `CUSTOMER` only (idempotent; preserves `deliveryStatus`) | Staff/Guest: `403`; foreign/missing: `404 NOTIFICATION_NOT_FOUND` |
| `GET` | `/admin/notifications/:notificationId` | `STAFF` + `notifications.read` + category scope | Customer/Guest/Missing perm: `403 NOTIFICATION_PERMISSION_DENIED`; outside scope/missing: `404` |
| `POST` | `/admin/notifications/:notificationId/retry` | `STAFF` + `notifications.retry` (checked before enqueueing) | Customer/Guest/Missing perm: `403 NOTIFICATION_PERMISSION_DENIED`; ineligible: `409 NOTIFICATION_NOT_ELIGIBLE_FOR_RETRY` |
| `GET` | `/admin/notifications` | `STAFF` + `notifications.read` + category scope | Customer/Guest/Missing perm: `403 NOTIFICATION_PERMISSION_DENIED` |
| `GET` | `/admin/notification-templates` | `STAFF` + `notifications.templates.read` | Customer/Guest/Missing perm: `403` |
| `POST` / `PATCH` | `/admin/notification-templates*` | `STAFF` + `notifications.templates.manage` | Customer/Guest/Missing perm: `403` |

## Security Controls

- All errors follow `{ statusCode, code, message, details, requestId, timestamp }` via `NotificationExceptionFilter`.
- Sensitive security notifications and provider metadata keys (`otp`, `pin`, `secret`, `token`, `password`, `apiKey`, `credential`) are automatically redacted in responses.
- Marketing consent changes write both `NotificationPreference` audit metadata and immutable `ConsentRecord` entries (`MARKETING_COMMUNICATIONS`), kept separate from transactional alerts.
