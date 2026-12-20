# Security Review

## Repository controls inspected

- DTO validation rejects unknown fields; customer/admin scopes are separated.
- Helmet security headers, restrictive production CSP/HSTS and origin allowlists
  are configured. Production wildcard CORS is rejected.
- Payment creation uses server-calculated amounts, order ownership checks,
  idempotency and provider/webhook validation.
- Mock payment and notification providers are blocked in production settings.
- Private MinIO documents are accessed through authorized paths.

These are source/configuration checks, not a penetration test or external
provider certification.

## Current dependency audit

An online `pnpm audit` on 2026-12-20 reported **3 moderate vulnerabilities**
and exited nonzero. All three are in transitive `stream-json@1.9.1`, pulled by
direct dependency `minio@8.0.7` in `@kisan/api`:

| Advisory            | Impact                                                | Patched range |
| ------------------- | ----------------------------------------------------- | ------------- |
| GHSA-528h-pc64-c93x | Crafted nested JSON may cause excessive CPU use       | `>=3.5.0`     |
| GHSA-hqr4-qq8f-hg3x | JSONC parsing repeatedly rescans accumulated comments | `>=3.6.0`     |
| GHSA-mjw6-4jj6-33hc | Prototype pollution in the assembler                  | `>=3.6.0`     |

MinIO declares `stream-json@^1.8.0`; patched releases are outside that major
range. A previous forced 3.x override broke MinIO's
`stream-json/jsonl/Parser.js` integration. No override or advisory suppression
is present. `pnpm audit --audit-level=high` exits successfully but still prints
the three moderate findings; this is a severity threshold, not a clean audit.
Reassess when MinIO publishes a compatible update.

## Accessibility and CI evidence

Local Playwright/axe-core 4.14.1 checks passed on 34 routes with zero automated
WCAG 2 A/AA, 2.1 A/AA and 2.2 AA-tagged violations. Admin and authenticated
portal routes were scanned without credentials in their unauthenticated state;
authenticated admin workflows and manual assistive-technology testing remain
unverified. Automated results are not a WCAG conformance claim.

GitHub Actions run
[#19](https://github.com/nachiketdeore011/Kisan/actions/runs/50615289508)
failed at Playwright E2E because the product sorting select on `/products`
had no accessible name. The select now has an associated label, and the
expanded local browser suite passes. Remediation commit
`0e64b24234eacbc62d5221fbf5a83936aff7ba86` passed all steps in
[run #20](https://github.com/nachiketdeore011/Kisan/actions/runs/50620837392).

## External blockers

- Payment gateway sandbox credentials and signed webhook delivery have not
  been supplied or tested.
- Email, SMS and WhatsApp provider credentials and delivery testing remain
  outstanding; no live messages were sent.
- GSTIN and HSN/tax treatment require company data and Chartered Accountant
  approval.
- Legal company information, privacy/terms/refund policies, domain and brand
  assets remain unverified.

No secrets or credential values are recorded in this document.
