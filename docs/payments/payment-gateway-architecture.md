# Payment Gateway Abstraction & Mock Provider (Task 10.3)

## Architecture Overview

The backend payment module (`apps/api/src/modules/payments`) is decoupled from any specific payment processor SDK (such as Razorpay or Cashfree) through a NestJS provider registry and a normalized gateway contract.

- **`PaymentGateway` contract** (`apps/api/src/modules/payments/gateway/payment-gateway.interface.ts`): Defines provider-independent operations:
  - `initiatePayment(request: GatewayInitiatePaymentRequest)`
  - `fetchPayment(request: GatewayFetchPaymentRequest)`
  - `verifyPayment(request: GatewayVerifyPaymentRequest)`
  - `normalizeResponse(rawOutcome: unknown)`
- **Identifier separation**: Core services and gateway requests explicitly separate:
  - `internalPaymentId` / `paymentReference`: Platform payment row UUID and human-readable `PAY-*` reference.
  - `paymentAttemptId`: Individual retryable `PaymentAttempt` UUID.
  - `providerOrderRef`: Gateway order or checkout session identifier (`Payment.gatewayOrderRef`, `PaymentAttempt.providerOrderRef`).
  - `providerTransactionRef`: Gateway transaction/payment identifier (`Payment.gatewayPaymentRef`, `PaymentAttempt.providerPaymentRef`).

## Normalized Gateway Responses

All gateway adapters return `NormalizedGatewayResponse` validated by `PaymentGatewayResponseValidator`:

- **Normalized statuses (`NormalizedGatewayStatus`)**: `CREATED`, `PENDING`, `SUCCESS`, `FAILED`, `EXPIRED`, `CANCELLED`.
- **Mandatory invariants enforced by `PaymentGatewayResponseValidator`**:
  - Response `provider` matches the requested `PaymentProvider`.
  - `currency` matches the expected currency (`INR`).
  - `amountPaise` (when present) is a positive integer strictly matching `Payment.expectedAmountPaise`.
  - Successful/active initiation outcomes include at least a `providerOrderRef` or `providerTransactionRef`.
  - Initiation responses **must never** bypass authoritative verification (`isAuthoritativelyVerified` must remain `false` during initiation; an initiation outcome of `'SUCCESS'` keeps the attempt in `PENDING` and the order in `PENDING_PAYMENT` until authoritative server-side verification / webhook confirmation in a future task).

## Provider Selection & Environment Restrictions

- **Configuration (`apps/api/src/config/env.schema.ts`)**:
  - `PAYMENT_PROVIDER`: `RAZORPAY | CASHFREE | MOCK` (defaults to `MOCK` in `development`/`test`).
  - `MOCK_PAYMENT_DEFAULT_OUTCOME`: Optional test/dev default (`CREATED | PENDING | SUCCESS | FAILED | EXPIRED`, default `CREATED`).
- **Startup enforcement (defense in depth)**:
  1. `validateEnv` fails startup if `NODE_ENV=production` leaves `PAYMENT_PROVIDER` unset or sets it to `MOCK`, and rejects unknown `PAYMENT_PROVIDER` values in all environments.
  2. `PaymentModule` only instantiates `MockPaymentGatewayProvider` into `PAYMENT_GATEWAY_PROVIDERS` when `environment` is `development` or `test`.
  3. `MockPaymentGatewayProvider` throws in its constructor if `environment === 'production'`.
  4. `PaymentGatewayRegistry` rejects `MOCK` registration/usage in `production` and throws `503 PAYMENT_PROVIDER_UNAVAILABLE` if an unregistered provider is selected — **never** falling back silently to `MOCK`.

## Mock Provider Capabilities (Development & Test Only)

`MockPaymentGatewayProvider` (`apps/api/src/modules/payments/gateway/mock-payment-gateway.provider.ts`) simulates gateway behavior in memory without network calls:

- Deterministic reference generation (`mock_ord_<paymentReference>_a<attemptNumber>` and `mock_txn_<paymentReference>_a<attemptNumber>`).
- Reproducible test outcomes (`CREATED`, `PENDING`, `SUCCESS`, `FAILED`, `EXPIRED`, `CANCELLED`), amount mismatches, currency mismatches, and thrown timeouts/errors via `setFixtureBehavior(key, behavior)` or `MOCK_PAYMENT_DEFAULT_OUTCOME`.
- No public HTTP endpoint is exposed to let customers toggle mock outcomes or mark payments successful.

## Transaction & Error-Handling Flow (`PaymentService.createAttempt`)

1. **Transaction 1**: Acquires `FOR UPDATE` row lock on `payments`, verifies ownership, status (`CREATED`/`PENDING`), currency (`INR`), provider availability via `PaymentGatewayRegistry`, and absence of active attempts; creates `PaymentAttempt` (`INITIATED`) and transitions `Payment` `CREATED` → `PENDING`.
2. **External Gateway Call**: Calls `gateway.initiatePayment(...)` outside database locks and validates the result with `PaymentGatewayResponseValidator`.
3. **Transaction 2**:
   - On `CREATED`: keeps attempt `INITIATED` and persists `providerOrderRef`, `providerPaymentRef`, non-sensitive `safeMetadata`, and `Payment.gatewayOrderRef` (if unset).
   - On `PENDING` or `SUCCESS` initiation: updates attempt to `PENDING` (awaiting verification) and persists safe references and non-sensitive `safeMetadata`.
   - On `FAILED`, `EXPIRED`, `CANCELLED`, timeout (`504 PAYMENT_GATEWAY_TIMEOUT`), amount mismatch (`409 PAYMENT_AMOUNT_MISMATCH`), or unexpected provider exception (`502 PAYMENT_GATEWAY_ERROR`): records the terminal attempt outcome with safe failure metadata (without raw stack traces, secrets, or cancelling the `CustomerOrder`) so customers can safely retry.

## Authoritative Verification, Expiry & Cancellation (`PaymentService`)

- **`verifyAndApplyAttemptResult`**: Executes `gateway.verifyPayment(...)` outside DB locks, validates via `PaymentGatewayResponseValidator`, rejects `SUCCESS` responses missing `isAuthoritativelyVerified: true` (`403 UNVERIFIED_PAYMENT_PROOF_REQUIRED`), and atomically marks `PaymentAttempt` `CAPTURED`, transitions `Payment` to `CAPTURED` via `PaymentLifecycleService`, and confirms `CustomerOrder` (`PENDING_PAYMENT` → `CONFIRMED` + `OrderStatusHistory`) without altering `OrderFulfilment.fulfilmentStatus`.
- **`expirePayment` / `cancelPayment`**: Atomically transitions open payments (`CREATED`/`PENDING`/`AUTHORIZED`) to `EXPIRED` or `CANCELLED` via `PaymentLifecycleService` and closes any open attempts in the same transaction.

## Local Development & Testing Commands

```powershell
# Unit & gateway contract/registry tests
pnpm --filter @kisan/api test

# End-to-end & PostgreSQL gateway integration tests (requires running kisan-postgres)
pnpm --filter @kisan/api test:e2e
```

## Real-provider testing status

- `RazorpayPaymentGatewayProvider` and `CashfreePaymentGatewayProvider` are implemented and registered with their provider-native signed webhook adapters in `PaymentModule`.
- Provider HTTP calls, webhook HMAC verification, replay-window validation, event normalization, durable intake, and queued reconciliation are implemented in code.
- No provider sandbox transaction or real signed webhook has been verified because provider accounts, credentials, and webhook secrets have not been supplied.
- Mock gateway and webhook adapters are available only in development/test and are not proof of real-provider readiness.
- See [payment-webhooks.md](./payment-webhooks.md) for webhook contracts, asynchronous reconciliation, and recovery behavior.
