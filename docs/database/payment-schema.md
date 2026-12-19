# Payment Database Schema (`Task 10.1`)

## Overview

This schema establishes the online-only payment database foundation for the single-company Indian natural foods e-commerce platform. It supports registered and guest customer orders, multiple retry attempts, immutable status transition logs, idempotent payment creation, and strict integer-paise financial invariants without storing sensitive card/UPI credentials or gateway secrets.

## Models & Purpose

| Table (`@@map`)          | Model                  | Purpose                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `payments`               | `Payment`              | Authoritative payment record linked to `CustomerOrder` and optionally `CustomerProfile`, tracking provider (`RAZORPAY`, `CASHFREE`, `MOCK`), method (`UPI`, `CREDIT_CARD`, `DEBIT_CARD`, `NET_BANKING`, `OTHER_SUPPORTED_ONLINE_METHOD`), status, integer-paise amounts (`expected_amount_paise`, `captured_amount_paise`, `refunded_amount_paise`), gateway references, and customer-safe failure messages. |
| `payment_attempts`       | `PaymentAttempt`       | Tracks individual gateway attempts (`attempt_number` unique per payment) so failed attempts are preserved and concurrent attempts cannot produce duplicate captured payments.                                                                                                                                                                                                                                |
| `payment_status_history` | `PaymentStatusHistory` | Immutable append-only audit log recording every payment lifecycle transition (`previous_status`, `new_status`, `change_source`, `reason`, `reference_identifier`, `recorded_at`).                                                                                                                                                                                                                            |

## Provider & Method Configuration

- **Online Payments Only:** `PaymentMethod` supports `UPI`, `CREDIT_CARD`, `DEBIT_CARD`, `NET_BANKING`, and `OTHER_SUPPORTED_ONLINE_METHOD`. Cash on Delivery and cash at pickup are intentionally excluded.
- **Provider Flexibility:** `PaymentProvider` supports `RAZORPAY`, `CASHFREE`, and `MOCK` (local development and automated testing only).

## Payment Lifecycle

See [payment-lifecycle.md](../payments/payment-lifecycle.md) for the full state transition table and Mermaid state diagram. Valid transitions are enforced in PostgreSQL by trigger `trg_payments_validate_transition`.

## Order Relationships

- `CustomerOrder` → `Payment` (`1:N`, `ON DELETE Restrict`): An order retains all historical payment attempts/records if an earlier payment fails, cancels, or expires. Partial unique index `uq_payments_single_inflight_or_captured_per_order` guarantees at most one active/authorized/captured/refunded payment per order at any time.
- `CustomerProfile` → `Payment` (`1:N`, `ON DELETE Restrict`, nullable): Set for registered customer orders and `NULL` for guest checkout orders.
- Payment amounts (`expected_amount_paise`) are stored independently from future catalog or order price edits.

## Financial Representation

- All monetary columns use integer **paise** (`1 INR = 100 paise`, `currency = 'INR'`).
- PostgreSQL `CHECK` constraints enforce:
  - `expected_amount_paise > 0`
  - `captured_amount_paise >= 0` and `captured_amount_paise <= expected_amount_paise`
  - `refunded_amount_paise >= 0` and `refunded_amount_paise <= captured_amount_paise`
  - `payment_attempts.attempt_number > 0` and `requested_amount_paise > 0`

## Security & Privacy Rules

- **Never stored:** Card numbers, CVV, card PIN, UPI PIN, raw gateway secrets, or raw sensitive gateway payloads.
- **Controlled Metadata:** Both `payments.safe_metadata` and `payment_attempts.safe_metadata` are restricted strictly to non-sensitive operational fields (such as normalized gateway status, provider timestamp, or non-PII payment method category).
- **Separated Failure Messages:** `safe_failure_message` stores customer-safe descriptions while raw internal diagnostics remain outside customer-visible tables.
- **Unpredictable References:** `payment_reference` is an opaque internal identifier and is never used as an authentication credential.

## Idempotency Preparation

- `payments.idempotency_key` (`UNIQUE`) prevents accidental duplicate `Payment` creation during retried checkout API requests.
- `uq_payments_single_inflight_or_captured_per_order` and `uq_payment_attempts_single_captured_per_payment` prevent concurrent attempts from confirming duplicate payments for one order.
- Gateway identifiers (`provider + gateway_payment_ref`, `provider + gateway_order_ref`, `provider + provider_payment_ref`) are uniquely constrained per provider.

## Indexes & PostgreSQL Constraints

- **Unique Constraints & Partial Unique Indexes:**
  - `payments.payment_reference`, `payments.idempotency_key`
  - `payments(provider, gateway_payment_ref)`, `payments(provider, gateway_order_ref)`
  - `uq_payments_single_inflight_or_captured_per_order` (`WHERE status IN ('CREATED', 'PENDING', 'AUTHORIZED', 'CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED')`)
  - `payment_attempts(payment_id, attempt_number)`, `payment_attempts(provider, provider_payment_ref)`
  - `uq_payment_attempts_single_captured_per_payment` (`WHERE attempt_status = 'CAPTURED'`)
- **Query Indexes:** `payments(order_id)`, `payments(customer_id)`, `payments(status)`, `payments(gateway_payment_ref)`, `payments(gateway_order_ref)`, `payments(provider)`, `payments(created_at)`, `payment_attempts(attempt_status)`, `payment_attempts(payment_id, attempt_number)`, `payment_status_history(payment_id, recorded_at)`, `payment_status_history(recorded_at)`.
- **Triggers:** `trg_payments_validate_transition` (state machine validation) and `trg_payment_status_history_immutable` (blocks `UPDATE` on status history).

## Migration Commands

```bash
pnpm db:validate
pnpm db:generate
pnpm db:migrate:dev
pnpm db:migrate:status
```
