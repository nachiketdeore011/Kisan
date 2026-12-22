# KISAN Project Audit — 2026-12-22

## Scope and evidence

This review inventories the GitHub repository and inspects critical paths across the Next.js storefront, NestJS API, authentication/session handling, payments/webhooks, inventory reservation, catalogue, AI shopping assistant, worker package, CI, Prisma migrations, and release documentation.

Repository inventory at review time: 547 tracked files, 423 app source/test/config files under the API, web and worker workspaces, 27 Prisma SQL migrations, and 41 documentation files.

This is a repository-level engineering review, not a line-by-line audit of every file, a penetration test, a live-provider certification, or a test run on the user's Windows machine. Existing test evidence below is taken from the committed release report and GitHub Actions history; the current PR's CI result must be checked separately.

## Summary

**Current classification: LOCAL TESTING READY — conditional. Not approved for production.**

The project has a substantial implementation: storefront and admin routes, NestJS API modules, authentication, catalogue, cart/order, inventory, B2B, payments, refunds, invoices, notifications, support, promotions, search, and worker infrastructure. The existing release report records passing local lint, typecheck, unit tests, build, API E2E, Playwright, accessibility automation, responsive checks, backup/restore rehearsal, and a small controlled load test.

The highest-priority remaining work is not cosmetic code cleanup. It is dependency remediation, live integration validation, authenticated end-to-end testing, business/legal/tax configuration, and operational readiness.

## Confirmed findings

### P1 — Dependency audit is not clean

The security review records three moderate advisories in transitive `stream-json@1.9.1`, reached through `minio@8.0.7`. The previous forced major override broke MinIO's parser integration, so the repository correctly avoids a blind override. The high-severity audit threshold passing does not mean the audit is clean.

**Required action:** Recheck the MinIO dependency tree and upstream compatibility, upgrade to a compatible patched MinIO release when available, run the complete test suite, then run an unfiltered `pnpm audit`. Do not suppress advisories or force an incompatible major version.

### P1 — Live payment flows are not certified

Razorpay and Cashfree adapters exist, but the release documents say sandbox credentials, real transaction tests and signed webhook delivery remain outstanding. Mock payments are suitable for development/test only.

**Required action:** Configure provider sandbox credentials outside source control; test create, authorize/capture, failure, duplicate webhook, invalid signature, timeout, refund and reconciliation cases. Confirm webhook secrets and replay windows. Keep production payment mode disabled until these tests pass.

### P1 — Notification delivery is not live

Email, SMS and WhatsApp adapters default to mock in local development and unconfigured in non-local environments. Live credentials and delivery tests are not present in the release evidence.

**Required action:** Select real vendors, configure secrets in the deployment secret manager, test delivery and failure/retry behavior, verify opt-out/consent and templates, and explicitly disable any channel not ready for launch.

### P1 — Business, GST and legal configuration blocks launch

The repository explicitly leaves company legal details, GSTIN, HSN classifications, tax treatment, privacy/terms/refund policies, final domain and brand assets unverified.

**Required action:** Supply verified company details; have a Chartered Accountant approve GSTIN/HSN/tax rules and invoice behavior; obtain legal approval for customer-facing policies; configure final domain, HTTPS and production CORS. Do not invent tax values or legal text.

### P1 — Authenticated live browser integration is incomplete

The recorded 59 Playwright tests passed, but the five added customer/checkout/admin/B2B workflow tests mock API responses. The accessibility scan also covered protected pages in unauthenticated states.

**Required action:** Add browser tests against a real isolated API/database for OTP registration/login, refresh/logout, customer order placement, payment sandbox/mock boundary, admin permissions, B2B approval and order flows. Run authenticated accessibility and keyboard/screen-reader review.

### P2 — Worker recovery behavior needs verification

The release report says the worker started and shut down cleanly, but restart persistence and retry behavior were not verified in that run.

**Required action:** Test worker restart with queued, active and failed jobs; retry/backoff; dead-letter or manual recovery; duplicate delivery/idempotency; graceful shutdown during active work; and observability/alerts.

### P2 — Full local orchestration and port conflict

The release report says `pnpm dev` was not run because port 3000 was occupied. The storefront scripts hard-coded port 3000. This PR removes that hard-coded port and documents the standard `PORT` override, retaining 3000 as the default.

**Fix in this PR:** `apps/web/package.json` now uses `next dev` and `next start`; run `$env:PORT = "3001"; pnpm dev:web` in PowerShell when Grafana occupies 3000. Full `pnpm dev` orchestration still needs to be tested with the desired ports and local environment.

### P2 — AI shopping assistant is not yet a production LLM integration

The inspected assistant service uses rule/keyword routing and grounded database/search lookups for product, promotion and customer-order responses. It records a configured provider label, but the inspected service does not invoke a real model provider. The current safety checks are pattern-based and should not be treated as a complete prompt-injection defence.

**Required action:** Decide whether the launch scope is a deterministic catalogue assistant or an LLM-based assistant. If LLM is required, add a provider adapter with server-side secret handling, strict tool allowlists, authorization checks at each tool call, output grounding, prompt-injection tests, PII minimization, rate/cost limits, timeout/fallback behavior and audit logging. Do not advertise it as a live generative AI assistant until a real provider is integrated and tested.

### P2 — Windows OneDrive file-lock cause remains unknown

The release report records Windows `os error 32` during frozen install under the OneDrive checkout. The same lockfile installed in `C:\dev\Kisan`, but the exact process holding the file handle was not identified.

**Required action:** Keep active development in a non-synchronized clone such as `C:\dev\Kisan`; do not delete locked dependency files or terminate processes by name. Verify the local clone after syncing the PR.

### P3 — Automated accessibility results have limits

The recorded axe scan found zero violations across 34 routes for the tested WCAG rule sets, and responsive checks passed for 13 routes at 375, 768 and 1440 px. These are useful automated checks, not a WCAG conformance claim.

**Required action:** Manually test keyboard-only navigation, focus visibility/order, screen-reader names and announcements, contrast in all states, authenticated dashboards, error/empty/loading states, and mobile assistive technology.

## Existing verification evidence (from the committed release report)

- Workspace lint, typecheck, unit tests and build: passed.
- API E2E: 18 suites / 60 tests passed with isolated services and mock providers.
- Playwright: 59 tests passed; five workflows use mocked API responses.
- axe: 34 routes scanned, zero automated violations in the configured WCAG tags.
- Responsive checks: 13 routes at 375 / 768 / 1440 px, no horizontal overflow.
- Backup/restore: isolated PostgreSQL rehearsal passed.
- Worker startup and graceful shutdown: passed; restart/retry not verified.
- Controlled load: a local 10-second / 5-user test passed. This is not production capacity evidence.
- Dependency audit: three moderate transitive advisories remain.
- GitHub Actions: the release report records a successful prior run; it does not establish the result of this new pull request.

## Recommended order of work

1. Merge and validate the configurable storefront port fix.
2. Resolve the dependency advisories without breaking MinIO compatibility.
3. Complete real API integration tests for payment and notification providers in sandbox.
4. Add authenticated browser E2E tests against the real API and isolated database.
5. Complete worker retry/restart/idempotency testing and operational monitoring.
6. Finalize company identity, GST/HSN, CA/legal policies, domain, HTTPS and production secrets.
7. Complete manual accessibility and security review.
8. Re-run the full CI/release checklist and only then make a staging/production decision.

## What cannot be completed from GitHub source alone

Real payment and messaging credentials, GSTIN and approved tax treatment, legal policies, production domain/DNS/HTTPS, production secrets, business-approved catalogue content, and manual assistive-technology testing require the owner or qualified providers. These must not be fabricated or committed to the repository.
