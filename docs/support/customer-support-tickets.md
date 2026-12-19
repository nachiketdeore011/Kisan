# Customer Support & Ticket Management System (Task 16)

## Architecture Overview

`apps/api/src/modules/support` provides ticket-based customer support for authenticated customers and verified guest orders (`x-guest-order-token`), backed by PostgreSQL, private MinIO attachment storage, Task 15 notification dispatch, and strict RBAC.

## Categories, Priority & Lifecycle

- **Configurable Categories** (initial defaults in `SupportConfiguration.enabledCategories`): `ORDER_ISSUE`, `DELIVERY_ISSUE`, `PAYMENT_ISSUE`, `REFUND_REQUEST`, `PRODUCT_QUALITY`, `PRODUCT_INFORMATION`, `DAMAGED_OR_MISSING_ITEM`, `INVOICE_OR_GST`, `ACCOUNT_ISSUE`, `OTHER`.
- **Priorities**: `LOW`, `NORMAL`, `HIGH`, `URGENT`. Customer ticket creation always assigns `config.defaultPriority` (`NORMAL`) while optionally recording `customerSuggestedPriority`; only staff with `support.tickets.manage` may update final priority.
- **Statuses**: `OPEN`, `ASSIGNED`, `IN_PROGRESS`, `WAITING_FOR_CUSTOMER`, `WAITING_FOR_INTERNAL_TEAM`, `RESOLVED`, `CLOSED`, `REOPENED` via `SupportLifecycleService`. Customers may reopen `RESOLVED` (and configured `CLOSED`) tickets only within `reopenWindowDays`.

## Public Replies vs Internal Notes

- **Customer-visible (`PUBLIC`)**: Customer ticket details (`GET /api/v1/support/tickets/:ticketId`), customer notifications, and staff replies default to `PUBLIC`.
- **Internal Notes (`INTERNAL`)**: Created exclusively via `POST /api/v1/admin/support/tickets/:ticketId/internal-notes` (or `visibility: 'INTERNAL'` with `support.tickets.internal-notes` permission). Internal notes are filtered out of customer API responses, omitted from admin views when the caller lacks `support.tickets.internal-notes`, and never sent in customer notifications.

## Attachment Security & MinIO Storage

- Uploads (`POST /api/v1/support/tickets/:ticketId/attachments`) accept `multipart/form-data` (`file`) and enforce `validateAndInspectAttachment` (`support-sanitizer.ts`):
  - Allowed formats: `image/jpeg`, `image/png`, `image/webp`, `application/pdf`.
  - Dual validation of file extension, declared MIME header, binary magic-byte signature (rejecting spoofed MIME or executables with `400`/`415`), configurable file size (`413 SUPPORT_ATTACHMENT_TOO_LARGE`), attachments-per-message cap, sanitized filenames, malware scanner hook, and SHA-256 verification.
  - Stored in private MinIO bucket (`MINIO_SUPPORT_BUCKET`, default `kisan-support-private`); MinIO upload occurs before inserting DB metadata so storage outages (`503 SUPPORT_STORAGE_UNAVAILABLE`) never leave dangling DB rows.

## SLA Tracking & Notification Integration

- `SupportLifecycleService` computes internal `slaFirstResponseTargetAt` and `slaResolutionTargetAt` in UTC while formatting business-facing outputs in `Asia/Kolkata` (`+05:30`). Expired SLAs flag `isOverdue` on `GET /api/v1/admin/support/sla` without auto-resolving tickets or exposing customer message text.
- `SupportNotificationService` emits deduplicated Task 15 `Notification` events in the customer's `preferredLanguage` (`ENGLISH`, `MARATHI`, `HINDI`) for customer-visible events only and operational alerts for assigned staff.

## Permissions & Routes (`/api/v1`)

| Permission | Scope |
|---|---|
| `support.tickets.read` | `GET /admin/support/tickets`, `GET /admin/support/tickets/:ticketId`, attachment download |
| `support.tickets.assign` | `PATCH /admin/support/tickets/:ticketId/assign` (active `STAFF` only) |
| `support.tickets.manage` | `PATCH /admin/support/tickets/:ticketId`, `POST /admin/support/tickets/:ticketId/resolve`, `PUT /admin/support/configuration` |
| `support.tickets.reply` | `POST /admin/support/tickets/:ticketId/messages` |
| `support.tickets.internal-notes` | `POST /admin/support/tickets/:ticketId/internal-notes` & viewing internal notes |
| `support.tickets.sla.read` | `GET /admin/support/sla` |

Customer routes (`/api/v1/support/tickets*`) require customer authentication or verified `x-guest-order-token` and conceal foreign resources with `404 SUPPORT_TICKET_NOT_FOUND`.
