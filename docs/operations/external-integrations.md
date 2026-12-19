# External Integrations

## Payments

Razorpay and Cashfree adapters exist, but real provider readiness requires account credentials, a sandbox transaction and verified signed webhook delivery. Mock remains development/test-only.

## Notifications

Email, SMS and WhatsApp providers require explicit configuration. Production must not use Mock; UNCONFIGURED is a safe non-delivery state until a real provider is supplied.

## Domain and brand

Set `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_TAGLINE` and `NEXT_PUBLIC_BRAND_MARK` only after verified business details are available.

## GST

No GSTIN, HSN classifications, tax rates or legal tax treatment are invented. Tax configuration requires Chartered Accountant verification before production.
