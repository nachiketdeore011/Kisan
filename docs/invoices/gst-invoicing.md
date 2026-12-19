# GST Invoicing Architecture (Task 13)

## Overview

`apps/api/src/modules/invoices` implements GST-compliant, immutable invoicing for captured orders in Indian Rupees (integer paise). Document generation and automatic fulfilment-triggered issuance run asynchronously via BullMQ (`INVOICE_QUEUE_NAME`) and `apps/worker` (`InvoiceBullWorker`), with PDF binaries stored privately in MinIO and verified by SHA-256 checksum on write and download.

## Eligibility & Issuance Workflow

An invoice is issued only when all of the following succeed:
1. Order exists and is neither `CANCELLED` nor `FAILED`.
2. Order has a captured/partially-refunded/refunded `Payment` covering `totalPayablePaise`.
3. Fulfilment milestone is reached (`deliveryTriggerStatus` default `DISPATCHED`; `pickupTriggerStatus` default `READY_FOR_PICKUP`) or manual issuance is requested on an eligible paid order.
4. An active, effective-dated `CompanyTaxProfile` with valid GSTIN and state code exists.
5. Every ordered product/variant has an effective `ProductTaxClassification` (`hsnSacCode` + `taxRateBps`).
6. Buyer details and place-of-supply Indian GST state code resolve cleanly (`B2B` requires verified `BusinessProfile` and valid GSTIN).
7. No `ISSUED` invoice already exists for the order (idempotent calls return the existing invoice).

## GST Calculation & Numbering

- **Integer / BigInt Arithmetic**: Extractive GST calculation (`GstCalculatorService`) handles GST-inclusive unit pricing without floating-point drift, allocates order discounts proportionally across lines, extracts intra-state CGST/SGST (even split with odd-paisa reconciliation) vs inter-state IGST, applies configured delivery charge tax policy (`NO_TAX`, `CONFIGURED_RATE`, `MAX_LINE_RATE`, `HIGHEST_LINE_VALUE_RATE`), and records any configured rounding adjustment explicitly.
- **Numbering (`InvoiceNumberingService`)**: Allocates transactionally in `invoice_number_sequences` using `Asia/Kolkata` April–March (or configured start month) financial years (`INV/YYYY-YY/0001`). Retrying PDF generation reuses the existing `invoiceNumber`.

## API Endpoints (`/api/v1`)

| Method | Path | Auth / Permission |
|---|---|---|
| `PUT` | `/admin/tax-configuration/company-profile` | `MAIN_ADMIN` (`tax.configure` / admin role) |
| `GET` | `/admin/tax-configuration/company-profile` | `MAIN_ADMIN` |
| `PUT` | `/admin/tax-configuration/products/:productId/classification` | `MAIN_ADMIN` |
| `POST` | `/admin/orders/:orderId/invoice/generate` | Staff `MAIN_ADMIN` + `invoices.generate` |
| `GET` | `/admin/invoices/:invoiceId` | Staff `invoices.read` |
| `GET` | `/admin/invoices` | Staff `invoices.read` (filtered + paginated) |
| `GET` | `/admin/invoices/:invoiceId/download` | Staff `invoices.read` (private MinIO stream) |
| `POST` | `/admin/invoices/:invoiceId/document/retry` | `MAIN_ADMIN` + `invoices.generate` |
| `GET` | `/orders/:orderId/invoice` | Owning `CUSTOMER` or verified `GUEST` (`x-guest-order-token`) |
| `GET` | `/orders/:orderId/invoice/download` | Owning `CUSTOMER` or verified `GUEST` |

All invoice errors use `InvoiceExceptionFilter` with standard envelope `{ statusCode, code, message, details, requestId, timestamp }`.

## Production & CA Verification Checklist

Before enabling live production invoice issuance, the company and its Chartered Accountant must verify and configure:
- Registered legal business name, PAN-derived GSTIN, and state of registration.
- Verified HSN/SAC code and GST rate per product (never auto-inferred from marketing tags).
- Delivery charge tax policy, discount allocation policy, rounding policy, and invoice legal terms.
- Official invoice series naming and financial-year issuance trigger points (`DISPATCHED` / `READY_FOR_PICKUP`).
