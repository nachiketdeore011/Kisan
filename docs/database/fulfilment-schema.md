# Delivery, Pickup & Order Fulfilment Schema (`apps/api/prisma/schema.prisma`)

Migrations:
- `20261219035000_add_fulfilment_management_system`
- `20261219035100_add_fulfilment_constraints`
- `20261219092000_add_serviceability_min_order_value`

## Models & Purpose

- **`FulfilmentConfiguration`** (`fulfilment_configurations`): Single-active operational policy (`uq_fulfilment_configurations_single_active`), configuring Sunday preorder enabled status, `Asia/Kolkata` timezone, Friday cutoff weekday/time, preparation offset days, Sunday operating window, `maxDeliveryAttempts`, rescheduling limits, and OTP/QR expiry/attempt limits.
- **`ServiceabilityRule`** (`serviceability_rules`): PIN-code serviceability, delivery zone, warehouse mapping, supported `FulfilmentExecutionType[]` (`HOME_DELIVERY`, `STORE_PICKUP`), verified `distanceKm`, pricing rule reference, optional `minOrderValuePaise`, effective dates, and `blackoutDates`.
- **`DeliveryPricingRule`** (`delivery_pricing_rules`): Zone-based pricing with `baseChargePaise`, distance & weight bands/steps, `minChargePaise`/`maxChargePaise`, and effective dates.
- **`DeliverySlot`** (`delivery_slots`): Date and UTC time-windowed capacity slots per fulfilment type/warehouse/zone with `capacity`, `bookedCapacity`, blackout toggles, `isSundayPreorderSlot`, and optional `bookingCutoffAt` (`CHECK` constraint `booked_capacity <= capacity`).
- **`Fulfilment`** (`fulfilments`): Unique per `CustomerOrder`, capturing `fulfilmentType`, `status`, `warehouseId`, immutable address/pickup/slot/pricing snapshots, integer `deliveryChargePaise` & `calculatedWeightGrams`, Sunday preorder metadata, and escalation `SupportTicket` link.
- **`DeliverySlotReservation`** (`delivery_slot_reservations`): Single `ACTIVE` reservation enforced per fulfilment via partial unique index `uq_delivery_slot_reservations_active_fulfilment`.
- **`DeliveryAgent`** (`delivery_agents`) & **`DeliveryAssignment`** (`delivery_assignments`): Supports internal `STAFF` and external delivery partners, zone/type capabilities, max active assignment capacity checks, and partial unique index `uq_delivery_assignments_active_fulfilment`.
- **`DeliveryAttempt`** (`delivery_attempts`): Numbered attempts per fulfilment capturing `DeliveryFailureReason` and `nextEligibleAction`.
- **`DeliveryVerification`** (`delivery_verifications`): Stores only cryptographic salted OTP hashes or opaque SHA-256 QR token hashes (`codeHash`), expiry, attempt counters, and usage state.
- **`FulfilmentStatusHistory`** & **`FulfilmentAuditEvent`**: Append-only tables protected by PostgreSQL `fn_fulfilment_history_immutable()` triggers.
- **`ProductVariant.weightGrams`**: Optional verified unit weight in integer grams for non-gram/kg packages (`ML`, `L`, `PCS`).
