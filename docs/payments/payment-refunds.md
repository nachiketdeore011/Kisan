# Payment Refund Workflow & Error Contracts (Task 12)

## Overview

Refunds follow a two-step operational approval workflow built on PostgreSQL row locking, atomic balance reservation (`Payment.reservedRefundPaise`), asynchronous BullMQ queue execution (`payment-refund-events`), durable outbox recovery (`recoverDueRefunds`), and strict error contracts across all 6 endpoints.

## Database Models (`apps/api/prisma/schema.prisma`)

- **`Refund` (`refunds`):** Tracks `refundReference`, unique `idempotencyKey`, `orderId`, `paymentId`, `amountPaise`, `currency` (`INR`), `status` (`PENDING_APPROVAL | APPROVED | REJECTED | PROCESSING | PROCESSED | FAILED | CANCELLED`), creator/approver/rejector user references, and retry state.
- **`RefundAttempt` (`refund_attempts`):** Tracks provider initiation attempts (`INITIATED | PENDING | SUCCEEDED | FAILED`) with unique `(refundId, attemptNumber)` and `(provider, providerRefundRef)`.
- **`RefundStatusHistory` (`refund_status_history`):** Immutable audit trail (protected by PostgreSQL trigger `trg_refund_status_history_immutable`).
- **`Payment.reservedRefundPaise`:** Protected by `chk_payments_reserved_refund_bounds` (`reserved_refund_paise >= 0 AND refunded_amount_paise + reserved_refund_paise <= captured_amount_paise`) so concurrent refund requests cannot over-allocate refundable balance.

## Endpoints & Permissions

| Method & Path                                  | Auth / Permission                            | Success Code  |
| ---------------------------------------------- | -------------------------------------------- | ------------- |
| `POST /api/v1/admin/orders/:orderId/refunds`   | Staff (`refunds.create`) + `Idempotency-Key` | `201` / `200` |
| `POST /api/v1/admin/refunds/:refundId/approve` | Staff (`refunds.approve` + `MAIN_ADMIN`)     | `202`         |
| `POST /api/v1/admin/refunds/:refundId/reject`  | Staff (`refunds.approve` + `MAIN_ADMIN`)     | `200`         |
| `GET /api/v1/admin/refunds/:refundId`          | Staff (`refunds.read`)                       | `200`         |
| `GET /api/v1/admin/refunds`                    | Staff (`refunds.read`)                       | `200`         |
| `GET /api/v1/orders/:orderId/refunds`          | Owning `CUSTOMER` or OTP-verified `GUEST`    | `200`         |

## Standard Refund Error Envelope

Every refund error response returns `{ statusCode, code, message, details, requestId, timestamp }` via `RefundExceptionFilter` and `createRefundIntakeMiddleware`, using centralized machine-readable codes defined in `refund-errors.ts`. Customer-facing routes conceal non-owned orders using `404 REFUND_ORDER_NOT_FOUND`.
