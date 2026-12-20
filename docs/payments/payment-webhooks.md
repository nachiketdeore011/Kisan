# Payment Webhook Processing System (Task 11)

## Overview

Payment providers deliver asynchronous webhook notifications directly to the API to confirm payment progress, capture, failure, or expiry. Every webhook is cryptographically verified over the **exact raw request body**, durably persisted in PostgreSQL (`payment_webhook_events`) with deduplication constraints, enqueued via **BullMQ + Redis** (`payment-webhook-events`) for processing by `@kisan/worker`, and backed by a database outbox recovery loop.

## Database Model (`PaymentWebhookEvent`)

- Table: `payment_webhook_events` (migration `20261216180151_add_payment_webhook_events`)
- **Uniqueness & Idempotency:** `UNIQUE (provider, provider_event_id)` prevents duplicate delivery processing even under concurrent load.
- **Event Statuses:** `RECEIVED`, `VERIFIED`, `PROCESSING`, `PROCESSED`, `FAILED`, `REJECTED`.
- **Privacy & Integrity:** Stores `payload_hash` (64-char SHA-256) and strictly sanitized `sanitized_event_data` (order/payment refs, amountPaise, currency, normalized outcome, occurredAt). Never stores signatures, secrets, cards, CVV, or UPI PINs.

## Webhook HTTP Contracts

### 1. Public Provider Webhook Intake

- **Endpoint:** `POST /api/v1/webhooks/payments/:provider`
- **Authentication:** Provider webhook signature over exact raw body bytes (`No customer Bearer auth`).
- **Pre-parse Middleware (`createWebhookRawBodyMiddleware`):**
  - Enforces `Content-Type: application/json` (`415 WEBHOOK_CONTENT_TYPE_UNSUPPORTED`).
  - Enforces `PAYMENT_WEBHOOK_BODY_LIMIT_BYTES` (`262144` bytes = 256 KB; `413 WEBHOOK_PAYLOAD_TOO_LARGE`).
  - Buffers exact `req.rawBody` prior to JSON parsing so signature verification cannot be broken by re-serialization.
  - Rate-limited by `WebhookRateLimitGuard` without affecting other APIs.
- **Responses:**
  - Newly persisted verified event: `202 Accepted` `{ received: true, duplicate: false, eventId, status: "RECEIVED" }` (or `"REJECTED"` for verified unsupported event types).
  - Duplicate event (`(provider, providerEventId)` already stored): `200 OK` `{ received: true, duplicate: true, eventId, status: "<stored status>" }`.
  - Error JSON shape (`WebhookExceptionFilter`): `{ statusCode, code, message }`:
    - `401 WEBHOOK_SIGNATURE_INVALID`
    - `400 WEBHOOK_PAYLOAD_INVALID`
    - `404 WEBHOOK_PROVIDER_NOT_FOUND`
    - `415 WEBHOOK_CONTENT_TYPE_UNSUPPORTED`
    - `413 WEBHOOK_PAYLOAD_TOO_LARGE`
    - `503 WEBHOOK_TEMPORARILY_UNAVAILABLE`

### 2. Development Mock Webhook Contract (Non-Production Only)

- **Endpoint:** `POST /api/v1/webhooks/payments/mock` (rejected with `404 WEBHOOK_PROVIDER_NOT_FOUND` in `production` or when `PAYMENT_PROVIDER !== MOCK`).
- **Headers:**
  - `X-Mock-Webhook-Timestamp`: Unix timestamp in seconds (validated within `PAYMENT_MOCK_WEBHOOK_TOLERANCE_SECONDS`, default `300`).
  - `X-Mock-Webhook-Signature`: `sha256=<hex_digest>` computed as HMAC-SHA256 using `PAYMENT_MOCK_WEBHOOK_SECRET` over `<timestamp>.<exact_raw_request_body>` with `crypto.timingSafeEqual`.
- **Supported Event Types:** `payment.pending` (`PENDING`), `payment.succeeded` (`SUCCESS`), `payment.failed` (`FAILED`), `payment.expired` (`EXPIRED`).

### 3. Internal Admin Webhook Endpoints

- **`GET /api/v1/admin/payment-webhook-events/:eventId`**
  - Requires authenticated `STAFF` with `payments.webhooks.read` (or `MAIN_ADMIN`).
  - Returns `404` when event does not exist or caller lacks permission (`401` if unauthenticated).
  - Returns `{ eventId, provider, providerEventId, eventType, status, retryCount, receivedAt, processedAt, errorCode }` with no secrets, signatures, or raw payload dumps.
- **`POST /api/v1/admin/payment-webhook-events/:eventId/retry`**
  - Requires authenticated `STAFF` with `payments.webhooks.retry` (or `MAIN_ADMIN`) and JSON `{ reason }` (`10-500` characters).
  - Returns `202 Accepted` `{ eventId, status: "RECEIVED", retryQueued }` for retryable verified `FAILED` events (`retryCount < maxRetries`), audit logging actor & reason; returns `409` for processed, rejected, unverified, or retry-exhausted events.

## Asynchronous BullMQ Processing, Recovery & Reconciliation

1. Intake persists verified events durably in PostgreSQL **before** returning `202`.
2. `PaymentWebhookQueueService` enqueues `{ eventId, correlationId }` to Redis/BullMQ (`payment-webhook-events`). If Redis is temporarily unreachable, intake still returns `202` and `apps/worker` (`PaymentWebhookBullWorker`) + `recoverDueEvents()` recover due `RECEIVED`/`VERIFIED`, scheduled `FAILED`, and stale-locked `PROCESSING` events using PostgreSQL as the source of truth.
3. Reconciliation inside `PaymentWebhookProcessorService.processEventById` runs atomically inside a PostgreSQL transaction (`FOR UPDATE` row lock on `payments`), checking:
   - Matching `(provider, providerOrderId, providerPaymentId)` against `PaymentAttempt`.
   - Exact `currency` and `expectedAmountPaise` match (amount/currency/ref mismatches are marked `FAILED` without altering payment/order balances).
   - Valid `PaymentLifecycleService` transition with `PaymentStatusChangeSource.WEBHOOK`, appending `PaymentStatusHistory` and confirming `CustomerOrder` (`PENDING_PAYMENT` → `CONFIRMED`) without changing `OrderFulfilment.fulfilmentStatus`.

## Local Testing Instructions

```powershell
# Start local PostgreSQL & Redis containers
docker compose up -d postgres redis

# Build contracts, API (including worker-runtime), and worker
pnpm --filter @kisan/contracts build
pnpm --filter @kisan/api build
pnpm --filter @kisan/worker build

# Run unit, worker, and E2E integration tests
pnpm --filter @kisan/api test
pnpm --filter @kisan/worker test
pnpm --filter @kisan/api test:e2e
```

## Production Prerequisites Before Enabling Real Gateways

- Supply Razorpay or Cashfree sandbox credentials and webhook secrets; configure the matching provider without exposing secrets in source control.
- Deliver provider-signed sandbox webhooks and verify signatures, event mapping, amount/currency matching, deduplication, retries, and final order/payment state transitions.
- Keep `NODE_ENV=production` and configure real `PAYMENT_PROVIDER` (`RAZORPAY` or `CASHFREE`) and `REDIS_URL` with TLS/auth where appropriate; `MockPaymentWebhookAdapter` is never registered in production.
