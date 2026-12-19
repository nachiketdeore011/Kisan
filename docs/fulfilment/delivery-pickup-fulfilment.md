# Delivery, Pickup & Order Fulfilment Management System (Task 17)

## Architecture Across All 8 Phases

1. **Fulfilment Foundation**: `apps/api/src/modules/fulfilment` adds centralized lifecycle state management (`CREATED` → `SCHEDULED` → `PROCESSING` → `PACKED` → `READY_FOR_PICKUP` / `ASSIGNED` → `DISPATCHED` → `OUT_FOR_DELIVERY` → `DELIVERED` / `PICKED_UP`, plus `DELIVERY_FAILED`, `RESCHEDULED`, `CANCELLED`) while synchronizing existing `CustomerOrder` and `OrderFulfilment` models without creating duplicate order or inventory systems.
2. **Serviceability & Slot Management**: PIN-code serviceability (starting with Nashik zones) validates `HOME_DELIVERY` vs `STORE_PICKUP`, effective windows, and blackout dates. Slot bookings use PostgreSQL row locks (`FOR UPDATE`) and conditional atomic increments (`booked_capacity < capacity`) with single-active reservation enforcement.
3. **Delivery Pricing Engine**: `FulfilmentPricingService` calculates delivery fees in integer paise from verified `ProductVariant` integer-gram weights (`G`, `KG`, or explicit `weightGrams`) and trusted `ServiceabilityRule.distanceKm` + `DeliveryPricingRule` bands/steps. Missing weight, distance, or active pricing rules fail safely with `409 FULFILMENT_CONFIGURATION_MISSING`.
4. **Order Scheduling & Warehouse Preparation**: Scheduling checks customer/verified-guest ownership, captured payment eligibility, FEFO sellable stock availability (excluding `QUARANTINED`/expired batches without double reservation), reserves slot capacity transactionally, commits inventory once at `PACKED`, and exposes customer-safe timelines.
5. **Delivery Assignment Management**: Supports `STAFF` and external partners, `AUTOMATIC` (load-balanced across eligible active zone agents, alerting operations staff if none are available) and `MANUAL` assignment/reassignment with mandatory audit reason, and agent-scoped `/api/v1/delivery/assignments*` access.
6. **OTP & QR Verification**: Generates cryptographically random 6-digit OTPs (salted SHA-256 hash) and opaque `kfqr_` QR tokens (SHA-256 hash), never logging or returning plaintext OTPs in HTTP responses. Enforces expiry, attempt caps, rate limiting, and atomic verification before marking `DELIVERED`/`PICKED_UP`.
7. **Failed Delivery & Rescheduling**: Records numbered delivery failures (`CUSTOMER_UNAVAILABLE`, `INCORRECT_ADDRESS`, `CUSTOMER_REFUSED`, `ACCESS_UNAVAILABLE`, `DELIVERY_PARTNER_ISSUE`, `OTHER`), escalates repeated failures (`attemptCount >= maxDeliveryAttempts`) to Task 16 `SupportTicket`, supports atomic rescheduling (reserving new slot before releasing old slot), and never auto-cancels orders or triggers automatic refunds.
8. **Sunday Preorder Fulfilment**: Evaluates configurable `Asia/Kolkata` Friday cutoffs in `FulfilmentConfiguration` against UTC timestamps, blocks post-cutoff scheduling (`409 FULFILMENT_CUTOFF_PASSED`) unless `MAIN_ADMIN` grants an audited override, and tracks Saturday prep and Sunday distribution slots.

## Permissions (`/api/v1`)

| Permission | Scope |
|---|---|
| `fulfilment.read` | `GET /admin/fulfilments`, `GET /admin/fulfilments/:fulfilmentId`, `GET /admin/fulfilment/sunday-preorder/config`, `POST /fulfilment/delivery-charge` |
| `fulfilment.manage` | `PATCH /admin/fulfilments/:fulfilmentId`, `POST /admin/fulfilments/:fulfilmentId/failure`, admin preorder override |
| `fulfilment.assign` | `POST /admin/fulfilments/:fulfilmentId/assign` |
| `fulfilment.verify` | `POST /admin/fulfilments/:fulfilmentId/verify` (plus assigned-agent validation) |
| `fulfilment.configuration.manage` | Serviceability & slot config; `MAIN_ADMIN` required for `PATCH /admin/fulfilment/sunday-preorder/config` and accepted with `MAIN_ADMIN` on pricing-rules |
| `fulfilment.pricing.manage` | `MAIN_ADMIN` required for `POST/PATCH /admin/fulfilment/pricing-rules` (with `fulfilment.pricing.manage` or `fulfilment.configuration.manage`) |
| `fulfilment.agents.manage` | `POST/PATCH /admin/fulfilment/agents` |

## Local Verification

```bash
pnpm --filter @kisan/api test
pnpm --filter @kisan/api exec node --experimental-vm-modules ./node_modules/jest/bin/jest.js --config ./test/jest-e2e.json --runInBand test/fulfilment.e2e-spec.ts
```
