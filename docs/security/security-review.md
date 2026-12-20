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
unverified. Five additional Playwright workflow tests use mocked API responses
for customer OTP/address management, checkout/cart, admin login/dashboard, and
B2B application flows; they do not prove authenticated live-API browser
integration. Automated results are not a WCAG conformance claim.

The original Playwright CI failure was an axe `select-name` violation on the
product sorting select on `/products`; it now has an associated label.
Remediation passed in
[run #20](https://github.com/nachiketdeore011/Kisan/actions/runs/50620837392).
GitHub Actions run
[#22](https://github.com/nachiketdeore011/Kisan/actions/runs/50624192795)
passed on commit `06462316ef7fcdca852291090ef93084796bb699`, including the
59-test browser suite with the five new mocked UI workflows. This CI result
does not resolve the dependency audit findings or establish external provider
readiness.

The Windows OneDrive frozen-install failure was `os error 32` on files under
`node_modules/.pnpm`. No project pnpm/Node process was found; VS Code and
OneDrive were running, but Windows handle enumeration was unavailable. The
exact lock owner remains unknown. A clean frozen install passed in
`C:\dev\Kisan`; this does not prove that the OneDrive checkout is repaired.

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
