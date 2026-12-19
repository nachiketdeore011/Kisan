# API Conventions (`apps/api`)

## Global Prefix & Versioning

- All HTTP endpoints are mounted under `/api/v1`.
- Health check endpoint: `GET /api/v1/health`
- Readiness check endpoint: `GET /api/v1/health/readiness`
- Payment endpoints: `POST /api/v1/payments`, `GET /api/v1/payments/:paymentId/status`, `GET /api/v1/payments/orders/:orderId`, `GET /api/v1/payments/:paymentId`, `POST/GET /api/v1/payments/:paymentId/attempts` (see [payment-lifecycle.md](./payments/payment-lifecycle.md))
- Refund endpoints: `POST /api/v1/admin/orders/:orderId/refunds`, `POST /api/v1/admin/refunds/:refundId/approve|reject|retry`, `GET /api/v1/admin/refunds`, `GET /api/v1/orders/:orderId/refunds` (see [payment-refunds.md](./payments/payment-refunds.md))
- Tax & Invoice endpoints: `/api/v1/admin/tax-configuration/*`, `/api/v1/admin/orders/:orderId/invoice/generate`, `/api/v1/admin/invoices/*`, `/api/v1/orders/:orderId/invoice*` (see [gst-invoicing.md](./invoices/gst-invoicing.md))
- Credit Note endpoints: `/api/v1/admin/refunds/:refundId/credit-note/prepare`, `/api/v1/admin/credit-notes/*`, `/api/v1/orders/:orderId/credit-notes*` (see [gst-credit-notes.md](./invoices/gst-credit-notes.md))
- Notification endpoints: `/api/v1/me/notification-preferences`, `/api/v1/me/notifications*`, `/api/v1/admin/notifications*`, `/api/v1/admin/notification-templates*` (see [notification-authorization.md](./notifications/notification-authorization.md))
- Support Ticket endpoints: `/api/v1/support/tickets*`, `/api/v1/admin/support/tickets*`, `/api/v1/admin/support/sla` (see [customer-support-tickets.md](./support/customer-support-tickets.md))
- Fulfilment, Delivery & Pickup endpoints: `/api/v1/fulfilment/*`, `/api/v1/orders/:orderId/fulfilment*`, `/api/v1/delivery/assignments*`, `/api/v1/admin/fulfilments*`, `/api/v1/admin/fulfilment/*` (see [delivery-pickup-fulfilment.md](./fulfilment/delivery-pickup-fulfilment.md))
- OpenAPI / Swagger UI (non-production only when enabled): `GET /api/v1/docs` (JSON spec at `/api/v1/docs-json`)

## Correlation IDs & Request Tracing

- `CorrelationIdMiddleware` inspects incoming `x-request-id` or `x-correlation-id` headers.
- Valid alphanumeric/dash/underscore/dot IDs (up to 64 characters) are preserved; otherwise a UUID v4 is generated.
- Every response includes the `x-request-id` header, and controllers can inject it via `@CorrelationId()`.

## Standardized Error Responses

All exceptions pass through `AllExceptionsFilter` and return:

```json
{
  "statusCode": 404,
  "errorCode": "NOT_FOUND",
  "message": "Cannot GET /api/v1/example",
  "requestId": "req-404-check",
  "timestamp": "2026-12-16T16:20:00.000Z"
}
```

- Stack traces are never returned to clients.
- In `production`, unexpected `5xx` errors return a generic message (`"An unexpected internal error occurred."`) without exposing internal service details.

## Structured Logging

- `StructuredLoggerService` writes newline-delimited JSON logs (`timestamp`, `level`, `context`, `requestId`, `method`, `path`, `statusCode`, `durationMs`).
- Sensitive keys (`password`, `token`, `secret`, `otp`, `authorization`, `cookie`, `credential`) are automatically redacted in structured log payloads.
- Request bodies, OTPs, and auth headers are never logged by `RequestLoggingInterceptor`.

## Health Check Contract

`GET /api/v1/health` returns non-sensitive service metadata only:

```json
{
  "status": "ok",
  "timestamp": "2026-12-16T16:20:00.000Z",
  "version": "0.1.0",
  "environment": "development"
}
```
