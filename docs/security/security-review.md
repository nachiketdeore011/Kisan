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
- Medium: Real GitHub Actions execution for the gap-closure workflow is required after the final commit.
- Low: Browser E2E and automated axe results require a working local Playwright installation.
- Current online audit: 3 moderate findings remain in the transitive `apps__api>minio>stream-json` path. A patched 3.7/MinIO compatibility override was rejected because it changes the CommonJS/ESM parser contract; no blind major suppression is used.

No secret values are recorded in this document.
