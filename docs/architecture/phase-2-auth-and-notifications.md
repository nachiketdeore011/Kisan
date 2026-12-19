# Phase 2 — Authentication, Session Management & Communication System

This document describes the hardened authentication, rotating session lifecycle, notification provider registry, delivery receipt webhooks, and business notification event hooks implemented in Phase 2.

## 1. Environment Configuration

| Variable | Default | Production Rule |
|---|---|---|
| `AUTH_TOKEN_SECRET` | _(unset)_ | Required, minimum 32 random chars. Generate with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"` |
| `AUTH_EXPOSE_DEV_OTP` | `false` | MUST be `false` in production (validated in `env.schema.ts`) |
| `AUTH_ACCESS_TOKEN_TTL_SECONDS` | `900` (15m) | Range `60`–`86400` |
| `AUTH_REFRESH_TOKEN_TTL_SECONDS` | `2592000` (30d) | Range `300`–`7776000` |
| `AUTH_OTP_TTL_SECONDS` | `300` (5m) | Range `60`–`900` |
| `AUTH_OTP_RESEND_COOLDOWN_SECONDS` | `30` | Range `10`–`300` |
| `AUTH_OTP_MAX_ATTEMPTS` | `5` | Range `3`–`10` |
| `AUTH_OTP_LOCK_MINUTES` | `15` | Range `1`–`120` |
| `AUTH_OTP_RATE_LIMIT_MAX` | `5` per 15m | Per mobile + purpose |
| `AUTH_OTP_IP_RATE_LIMIT_MAX` | `20` per 15m | Per IP hash |
| `AUTH_COOKIE_ENABLED` | `true` | Sets `HttpOnly` refresh cookies + CSRF double-submit cookie |
| `AUTH_COOKIE_SECURE` | `false` (dev/test), `true` (staging/prod) | MUST be `true` when `AUTH_COOKIE_SAME_SITE=none` |
| `AUTH_COOKIE_SAME_SITE` | `lax` | `lax` / `strict` / `none` |
| `AUTH_COOKIE_DOMAIN` | _(unset)_ | Optional cookie domain |
| `EMAIL_PROVIDER` | `MOCK` (dev/test), `UNCONFIGURED` (prod) | `MOCK` forbidden in production |
| `SMS_PROVIDER` | `MOCK` (dev/test), `UNCONFIGURED` (prod) | `MOCK` forbidden in production |
| `WHATSAPP_PROVIDER` | `MOCK` (dev/test), `UNCONFIGURED` (prod) | `MOCK` forbidden in production |
| `NOTIFICATION_PROVIDER_TIMEOUT_MS` | `5000` | Range `500`–`30000` |
| `NOTIFICATION_WEBHOOK_SECRET` | _(unset)_ | Required (min 32 chars) to accept delivery receipt callbacks |
| `NOTIFICATION_WEBHOOK_TOLERANCE_SECONDS` | `300` | Replay tolerance window for `x-notification-timestamp` |

## 2. Authentication & OTP API Contracts

All authentication endpoints are mounted under `/api/v1/auth`. Error responses follow the standard envelope:

```json
{
  "statusCode": 401,
  "code": "AUTH_OTP_INVALID",
  "message": "The OTP code is invalid",
  "details": [],
  "requestId": "request-uuid",
  "timestamp": "2026-12-19T10:30:00.000Z"
}
```

### Send Customer OTP — `POST /api/v1/auth/customer/send-otp`

Request:
```json
{
  "mobileNumber": "+919876543210",
  "purpose": "CUSTOMER_LOGIN"
}
```

Response (`200 OK`):
```json
{
  "challengeId": "550e8400-e29b-41d4-a716-446655440000",
  "purpose": "CUSTOMER_LOGIN",
  "expiresAt": "2026-12-19T10:35:00.000Z",
  "resendAvailableAt": "2026-12-19T10:30:30.000Z"
}
```

`devOtp` is returned **only** when `NODE_ENV !== 'production'` and `AUTH_EXPOSE_DEV_OTP=true`. Previously active unconsumed challenges for the same `(mobileNumber, purpose)` are invalidated automatically on resend. If the SMS adapter fails, the challenge is immediately invalidated and `503 AUTH_OTP_DELIVERY_FAILED` is returned.

### Verify Customer OTP — `POST /api/v1/auth/customer/verify-otp`

Request:
```json
{
  "challengeId": "550e8400-e29b-41d4-a716-446655440000",
  "mobileNumber": "+919876543210",
  "otp": "123456",
  "deviceInfo": "Web Browser"
}
```

Response (`200 OK`):
```json
{
  "sessionId": "uuid",
  "userType": "CUSTOMER",
  "accessToken": "<payload>.<hmac>",
  "refreshToken": "<opaque-token>",
  "accessTokenExpiresAt": "2026-12-19T10:45:00.000Z",
  "refreshTokenExpiresAt": "2027-01-18T10:30:00.000Z",
  "tokenType": "Bearer",
  "isNewCustomer": false,
  "user": { "id": "uuid", "customerId": "uuid", "mobileNumber": "+919876543210" }
}
```

When `AUTH_COOKIE_ENABLED=true`, the server also sets:
- `kisan_customer_refresh` (`HttpOnly`, `Path=/api/v1/auth`, `SameSite=Lax`, `Secure` in staging/prod)
- `kisan_csrf_token` (`HttpOnly=false`, `Path=/`, double-submit CSRF token)

### Staff Login — `POST /api/v1/auth/staff/login`

Uses the same cookie mechanism with `kisan_staff_refresh` (`HttpOnly`, `Path=/api/v1/auth`). Staff and customer sessions remain strictly isolated.

### Rotate Refresh Token — `POST /api/v1/auth/refresh`

Two supported modes:
1. **Cookie-based browser flow (recommended):** Send empty JSON body `{ "scope": "customer" }` (or `"staff"`) with `credentials: 'include'` and header `x-csrf-token: <kisan_csrf_token cookie value>`. Origin and CSRF double-submit are verified. The rotated refresh token is written back into the `HttpOnly` cookie and **omitted** from the JSON body.
2. **Explicit body flow (API / mobile / tests):** Send `{ "refreshToken": "<opaque-token>" }`.

Security guarantees:
- Refresh tokens are stored only as SHA-256 hashes in `auth_sessions.refresh_token_hash`.
- Access tokens carry `tokenKind: "ACCESS"`; `HmacActorTokenVerifier` explicitly rejects `tokenKind: "REFRESH"`.
- Atomic rotation revokes the previous session row (`revocationReason: "ROTATED"`).
- Reusing a revoked/rotated refresh token (or losing a concurrent rotation race) revokes the **entire** `tokenFamilyId` (`revocationReason: "TOKEN_REUSE_DETECTED"`), records `SESSION_REUSE_DETECTED` in `auth_audit_events`, emits a security alert notification, and returns `401 AUTH_SESSION_REVOKED`.

### Logout — `POST /api/v1/auth/logout` & `POST /api/v1/auth/logout-all`

Revokes the current session (or all active sessions for the user), clears auth cookies, and logs audit events.

## 3. Frontend Session Refresh Coordinator (`apps/web/src/lib/auth-session.ts`)

All API clients (`business-api.ts`, `commerce-api.ts`, `promotion-api.ts`) route requests through `authorizedFetch()`:
- Keeps customer (`kisan_b2b_customer_token`) and admin (`kisan_b2b_admin_token`) scopes separate.
- Uses an in-flight promise lock per scope so concurrent `401` responses trigger **at most one** `POST /api/v1/auth/refresh` request.
- Never retries `/auth/*` endpoints and retries a failed request at most once (no infinite loops).
- Preserves guest cart token (`localStorage.kisan_guest_cart_token`) when a session expires.
- Calls `POST /api/v1/auth/logout` on sign-out via `logoutSession(scope)`.

## 4. Notification Delivery Infrastructure

### Provider Adapters
- Interfaces: `NotificationChannelProvider` (`EMAIL`, `SMS`, `WHATSAPP`) and `SmsOtpProvider`.
- Registry: `NotificationProviderRegistry` enforces startup safety (`onModuleInit`) — `MOCK` providers throw in `production`.
- `DevMockNotificationProvider` / `DevMockSmsOtpProvider`: dev/test only. Always return `status: 'ACCEPTED_BY_PROVIDER'` with `isMock: true`. **Never** mark external messages as `DELIVERED`.
- `UnconfiguredNotificationProvider` / `UnconfiguredSmsOtpProvider`: explicit failure (`NOTIFICATION_PROVIDER_NOT_CONFIGURED`) when no real vendor adapter has been configured.
- Production vendor selection/credentials are intentionally left unconfigured until the business selects providers (e.g., SES/Postmark/Resend for email, MSG91/Twilio/SNS for SMS, Meta WhatsApp Cloud API/Gupshup for WhatsApp).

### Delivery Status Lifecycle
- `QUEUED` → `PROCESSING` → `ACCEPTED_BY_PROVIDER` / `SENT` → `DELIVERED` (via authenticated webhook callback only for external channels) or `FAILED` / `SUPPRESSED`.
- `IN_APP` notifications are marked `DELIVERED` once persisted inside PostgreSQL.
- `notifications.idempotency_key` (unique) prevents duplicate notification records per domain event.
- BullMQ worker (`apps/worker/src/notification.worker.ts`) uses `exponential-jitter` backoff (`50%`–`100%` jitter capped at `60s`).

### Delivery Receipt Webhook — `POST /api/v1/webhooks/notifications/:provider`

Required headers:
- `x-notification-timestamp`: Unix timestamp in seconds (must be within `NOTIFICATION_WEBHOOK_TOLERANCE_SECONDS`).
- `x-notification-signature`: HMAC-SHA256 hex digest of `${timestamp}.${JSON.stringify(body)}` using `NOTIFICATION_WEBHOOK_SECRET`.

Body:
```json
{
  "providerMessageRef": "provider_msg_id",
  "status": "DELIVERED",
  "providerEventId": "evt_123"
}
```

Terminal `DELIVERED` state is never downgraded by late/duplicate callbacks.

## 5. Business Notification Events

All events enqueue asynchronously via `NotificationService.enqueueDomainNotification()` (never synchronous sends in controllers; failures never roll back committed orders/payments) with `en`/`mr`/`hi` templates and English fallback:
- **Auth (`auth`):** `LOGIN_SUCCEEDED`, `SESSION_REUSE_DETECTED`, `LOGOUT_ALL` (mandatory security category, sensitive body redacted)
- **Orders (`orders`):** order creation and staff/customer status changes (including cancellation)
- **Payments (`payments`):** `PAYMENT_SUCCEEDED`, `PAYMENT_FAILED`
- **Refunds (`refunds`):** `REFUND_INITIATED`, `REFUND_COMPLETED`, `REFUND_FAILED`
- **Invoices (`invoices`):** `INVOICE_ISSUED`
- **Credit Notes (`credit-notes`):** `CREDIT_NOTE_ISSUED`
- **Existing modules reused:** `BusinessNotificationService`, `FulfilmentNotificationService`, `SupportNotificationService`, `PromotionNotificationService`.

## 6. Troubleshooting

- **`AUTH_OTP_DELIVERY_FAILED` (503):** Expected in staging/production when `SMS_PROVIDER=UNCONFIGURED`. Configure a real SMS adapter and credentials.
- **`MOCK ... provider cannot be used in production`:** Set `EMAIL_PROVIDER`, `SMS_PROVIDER`, `WHATSAPP_PROVIDER` to `UNCONFIGURED` or a real provider adapter name in production.
- **`AUTH_CSRF_INVALID` (403) on `/auth/refresh`:** Ensure browser requests use `credentials: 'include'`, send the `x-csrf-token` header matching the `kisan_csrf_token` cookie, and originate from `CORS_ORIGINS`.
- **`NOTIFICATION_WEBHOOK_SIGNATURE_INVALID` (401):** Verify `NOTIFICATION_WEBHOOK_SECRET` (min 32 chars) and ensure the HMAC covers `${timestamp}.${JSON.stringify(body)}`.
- **OneDrive file lock during `pnpm` commands:** On Windows workspaces inside OneDrive, pass `--config.verify-deps-before-run=false` to `pnpm` commands or pause OneDrive sync before `pnpm install`.
