# Security Review

## Completed checks

- API uses Nest global DTO validation and forbids unknown DTO fields.
- Helmet security headers are enabled; production HSTS/CSP settings are restrictive.
- CORS origin allowlists are enforced and wildcard production CORS is rejected.
- Customer, staff and refresh-cookie authentication includes RBAC and CSRF controls.
- Payment providers use server-side amount/order verification and signed webhooks.
- Mock payment and notification providers are prohibited in production configuration.
- Private MinIO documents are expected to use authorized download paths rather than public buckets.

## Findings to remain release-blocked

- Medium: Real provider sandbox credentials and signed webhook delivery have not been supplied or verified.
- Medium: Tax configuration is not Chartered Accountant verified.
- Medium: Public legal pages and final business contact information remain placeholders.
- Medium: Production GitHub Actions has not yet executed on GitHub.
- Low: Local benchmark and browser E2E results require a live service environment.
- Medium: Offline `pnpm audit --offline` found 12 dependency vulnerabilities: 2 high, 9 moderate and 1 low. Affected areas include `decode-uri-component`, Prisma's `effect`, MinIO transitive `stream-json`, and CLI tooling `glob`/`minimatch`.

No secret values are recorded in this document.
