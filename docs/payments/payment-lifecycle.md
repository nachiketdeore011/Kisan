# Payment Lifecycle & State Transitions

## Overview

Payments follow a strict, server-verified lifecycle. Frontend redirect callbacks are never treated as proof of payment—status transitions to `AUTHORIZED`, `CAPTURED`, or `FAILED` must be verified server-side via payment gateway APIs or signed webhooks in Task 10.2+.

## Valid State Transitions

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> PENDING: Gateway order/intent created
    CREATED --> FAILED: Initiation rejected
    CREATED --> CANCELLED: Cancelled before attempt
    CREATED --> EXPIRED: Session expired

    PENDING --> AUTHORIZED: Gateway authorization confirmed
    PENDING --> CAPTURED: Instant capture (e.g. UPI)
    PENDING --> FAILED: Payment attempt failed
    PENDING --> CANCELLED: Customer or system cancelled
    PENDING --> EXPIRED: Payment window timed out

    AUTHORIZED --> CAPTURED: Capture verified
    AUTHORIZED --> FAILED: Capture failed
    AUTHORIZED --> CANCELLED: Authorization voided
    AUTHORIZED --> EXPIRED: Authorization window expired

    CAPTURED --> PARTIALLY_REFUNDED: Partial refund settled
    CAPTURED --> REFUNDED: Full refund settled

    PARTIALLY_REFUNDED --> PARTIALLY_REFUNDED: Additional partial refund
    PARTIALLY_REFUNDED --> REFUNDED: Remaining amount refunded

    FAILED --> [*]
    CANCELLED --> [*]
    EXPIRED --> [*]
    REFUNDED --> [*]
```

## Transition Rules & Enforcement

| Current State                                | Allowed Next States                                        |
| -------------------------------------------- | ---------------------------------------------------------- |
| `CREATED`                                    | `PENDING`, `FAILED`, `CANCELLED`, `EXPIRED`                |
| `PENDING`                                    | `AUTHORIZED`, `CAPTURED`, `FAILED`, `CANCELLED`, `EXPIRED` |
| `AUTHORIZED`                                 | `CAPTURED`, `FAILED`, `CANCELLED`, `EXPIRED`               |
| `CAPTURED`                                   | `PARTIALLY_REFUNDED`, `REFUNDED`                           |
| `PARTIALLY_REFUNDED`                         | `PARTIALLY_REFUNDED`, `REFUNDED`                           |
| `FAILED`, `CANCELLED`, `EXPIRED`, `REFUNDED` | _(Terminal — no further transitions)_                      |

- **Database Enforcement:** Trigger `trg_payments_validate_transition` on `payments` rejects invalid transitions at the PostgreSQL layer.
- **Audit Trail:** Every status change records an immutable `PaymentStatusHistory` entry capturing `previous_status`, `new_status`, `change_source` (`BACKEND`, `PAYMENT_GATEWAY`, `WEBHOOK`, `ADMINISTRATOR`, `SYSTEM`), `reason`, and `reference_identifier`.
- **Retry Isolation:** An unsuccessful `PaymentAttempt` does not automatically cancel the parent `CustomerOrder`; customers may retry within the allowed payment window.

## Task 10.2 Service Architecture, Idempotency & Authorization

### Idempotency Behavior (`POST /api/v1/payments`)

- Every payment initiation request requires an `Idempotency-Key` HTTP header (`1–128` safe characters).
- `PaymentService.initiatePayment` runs inside a PostgreSQL transaction (`PrismaService.$transaction`) and enforces uniqueness via `payments.idempotency_key` (`UNIQUE`) and partial unique index `uq_payments_single_inflight_or_captured_per_order`.
- **Same key + same order/provider/method + matching owner:** Returns `200 OK` with the existing `Payment` record without creating duplicates.
- **Same key + different order/provider/method/owner:** Returns `409 Conflict` (`IDEMPOTENCY_KEY_CONFLICT`).
- **Concurrent requests:** Payment initiation first locks its `customer_orders` row with PostgreSQL `SELECT ... FOR UPDATE`, then re-reads and validates the order before checking the idempotency key and active payments. This serializes creation attempts for one order: a concurrent same-key request replays the committed payment, while a different-key request receives `409 Conflict` (`ACTIVE_PAYMENT_ALREADY_EXISTS`). The unique idempotency constraint and `P2002` recovery remain as safeguards, including when a key is concurrently used for different orders.

### API Endpoints (`/api/v1/payments`)

| Method & Path                               | Access                                                   | Purpose                                                                                                                              |
| ------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `POST /api/v1/payments`                     | Owning `CUSTOMER` or verified `GUEST`                    | Initiates or replays an idempotent payment using server-side `CustomerOrder.totalPayablePaise` (frontend amount tampering rejected). |
| `GET /api/v1/payments/:paymentId/status`    | Owning `CUSTOMER`, verified `GUEST`, or privileged staff | Returns customer-safe payment status, attempts, and status history (omits `safeMetadata`, `failureCode`, and gateway references).    |
| `GET /api/v1/payments/orders/:orderId`      | Owning `CUSTOMER`, verified `GUEST`, or privileged staff | Returns customer-safe latest payment status for an order.                                                                            |
| `GET /api/v1/payments/:paymentId`           | `MAIN_ADMIN` only                                        | Returns privileged payment diagnostics (`gatewayOrderRef`, `gatewayPaymentRef`, `failureCode`, `safeMetadata`).                      |
| `POST /api/v1/payments/:paymentId/attempts` | Owning `CUSTOMER` or verified `GUEST`                    | Creates a new `PaymentAttempt` (`INITIATED`), transitions `CREATED` → `PENDING`, and blocks duplicate active attempts.               |
| `GET /api/v1/payments/:paymentId/attempts`  | Owning `CUSTOMER`, verified `GUEST`, or privileged staff | Lists sanitized payment attempts.                                                                                                    |

### Authorization & Security Rules

- `ActorContextGuard` authenticates callers via signed bearer tokens (`Authorization: Bearer <token>`) or verified guest checkout tokens (`x-guest-order-token`) bound to `CustomerOrder.guestOtpVerificationStatus = 'VERIFIED'` and `guestOtpVerificationRef`.
- Ordinary staff roles (`CUSTOMER_SUPPORT`, `OPERATIONS_MANAGER`, `WAREHOUSE_STAFF`, etc.) do **not** gain financial payment access; `MAIN_ADMIN` (or explicit `payments.read` permission) is required for privileged endpoints.
- `PaymentLifecycleService` blocks any transition to `AUTHORIZED` or `CAPTURED` unless authoritative gateway or webhook verification evidence (`PAYMENT_GATEWAY` / `WEBHOOK` + non-empty `gatewayPaymentRef` + exact `expectedAmountPaise`) is provided.

### Local Testing & Known Limitations

- Run payment unit tests: `pnpm --filter @kisan/api test`
- Run payment & PostgreSQL integration tests (requires running `kisan-postgres`): `pnpm --filter @kisan/api test:e2e`
- The PostgreSQL lifecycle E2E test covers concurrent same-key replay, sequential replay, conflicting key reuse, concurrent different-key requests for one order, one initial status-history entry, and rollback of a failed payment initialization transaction.
- See [payment-gateway-architecture.md](./payment-gateway-architecture.md) for Task 10.3's provider-independent `PaymentGateway` interface, `PaymentGatewayRegistry`, normalized responses, and `MockPaymentGatewayProvider` rules.
- **External provider verification blockers:**
  - Razorpay and Cashfree REST gateway adapters and provider-native signed webhook adapters are implemented and registered. Their sandbox requests, signed webhook delivery, and end-to-end refund behavior remain unverified until real sandbox credentials and webhook secrets are supplied.
  - `MOCK` is registered only in `development` and `test` and rejected in `production`; mock tests do not establish real provider readiness.
  - `ActorContextGuard` uses `HmacActorTokenVerifier` (`AUTH_TOKEN_SECRET`) as the interim token verification port until AWS Cognito JWT verification is integrated.
