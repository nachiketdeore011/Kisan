# GST Credit Note Management System (Task 14)

## Overview

`apps/api/src/modules/credit-notes` links settled (`PROCESSED`) refunds to `ISSUED` invoices via explicit line and charge allocations, server-side GST recalculation from original invoice snapshots, dual-control draft/approval/issuance governance, searchable PDFKit documents in private MinIO storage, and BullMQ asynchronous processing (`CREDIT_NOTE_QUEUE_NAME` / `CreditNoteBullWorker`).

## Lifecycle & Eligibility

1. **Eligibility**: A credit note may be prepared only when `refund.status === 'PROCESSED'` and the order has an `ISSUED` invoice.
2. **Draft Preparation**: Authorized staff with `credit-notes.create` prepare a `PENDING_APPROVAL` draft specifying `creditNoteType` (`GST` or `COMMERCIAL`), `reason`, and explicit invoice-line/delivery allocations.
3. **Allocation Reservations**: Pending/approved/issued drafts reserve remaining invoice quantities, line amounts, and refund balances under PostgreSQL `FOR UPDATE` row locks on the `Refund` and `Invoice`. Rejected drafts (`REJECTED`) immediately release reserved allocations.
4. **Approval & Issuance**:
   - Only `MAIN_ADMIN` users holding explicit database permission `credit-notes.approve` may approve or reject drafts.
   - Only `MAIN_ADMIN` users holding explicit database permission `credit-notes.issue` may issue approved credit notes (idempotent replay returns the existing credit note number).
   - If `CompanyTaxProfile.autoIssueCreditNotesOnApproved` is enabled, approval enqueues background issuance via BullMQ.
   - Failed PDF uploads never alter the issued credit note number and can be retried cleanly via `POST /api/v1/admin/credit-notes/:creditNoteId/document/retry`.

## API Contracts (`/api/v1`) & RBAC

| Endpoint | Required Permission / Rule | Status Codes |
|---|---|---|
| `POST /admin/refunds/:refundId/credit-note/prepare` | Staff with DB `credit-notes.create` | `201`, `400`, `401`, `403`, `404`, `409` |
| `POST /admin/credit-notes/:creditNoteId/approve` | `MAIN_ADMIN` + DB `credit-notes.approve` | `202`, `400`, `401`, `403`, `404`, `409` |
| `POST /admin/credit-notes/:creditNoteId/reject` | `MAIN_ADMIN` + DB `credit-notes.approve` | `200`, `400`, `401`, `403`, `404`, `409` |
| `POST /admin/credit-notes/:creditNoteId/issue` | `MAIN_ADMIN` + DB `credit-notes.issue` | `201` (or `200` replay), `400`, `401`, `403`, `404`, `409` |
| `POST /admin/credit-notes/:creditNoteId/document/retry` | `MAIN_ADMIN` + DB `credit-notes.issue` | `200`, `401`, `403`, `404`, `503` |
| `GET /admin/credit-notes/:creditNoteId` | Staff with DB `credit-notes.read` | `200`, `401`, `403`, `404` |
| `GET /admin/credit-notes` | Staff with DB `credit-notes.read` | `200`, `400`, `401`, `403` |
| `GET /admin/credit-notes/:creditNoteId/download` | Staff with DB `credit-notes.read` | `200` (`application/pdf`), `401`, `403`, `404`, `503` |
| `GET /orders/:orderId/credit-notes` | Owning `CUSTOMER` or verified `GUEST` (`ISSUED` only) | `200`, `401`, `403` (staff), `404` |
| `GET /orders/:orderId/credit-notes/:creditNoteId/download` | Owning `CUSTOMER` or verified `GUEST` (`ISSUED` only) | `200` (`application/pdf`), `401`, `403` (staff), `404`, `503` |

## CA Review Before Production

Before production use, CA sign-off is required for:
- Commercial vs GST credit-note selection policy (`autoIssueCreditNotesOnApproved`, GST Section 34 applicability deadlines, and delivery/goodwill credit tax treatment).
- Credit-note numbering series (`creditNoteSeries`) and statutory declaration text.
