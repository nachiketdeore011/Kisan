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
- Resolved: The latest online `pnpm audit` reports no known vulnerabilities. Earlier offline findings were superseded by compatible dependency resolution and the latest online result.

No secret values are recorded in this document.
