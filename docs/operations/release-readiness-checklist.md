# Release Readiness Checklist

## Local and repository verification

- [x] `pnpm install --frozen-lockfile` passed in the non-OneDrive Windows clone at `C:\dev\Kisan`; the lockfile was unchanged.
- [ ] Environment configuration verified. `pnpm env:check` exited 0 in the clean clone, but no `.env` existed, so no configured application values were validated. The OneDrive environment check warned that `AUTH_TOKEN_SECRET` is missing.
- [x] Prisma client generation and schema validation passed.
- [x] All 27 migrations applied to fresh isolated PostgreSQL database `kisan_audit_20261220`.
- [x] Workspace lint, typecheck, unit tests and full build passed.
- [x] API E2E passed locally: 18 suites/60 tests using isolated services and mock providers.
- [x] Playwright passed locally: 59 tests, including five mocked customer/checkout/admin/B2B interaction workflows. These five UI tests do not represent authenticated browser sessions against the live API.
- [x] Automated axe scan passed with 0 violations on 34 routes; authenticated dashboard/manual accessibility review remains open.
- [x] Responsive checks passed on 13 routes at 375px, 768px and 1440px with no horizontal overflow.
- [x] Local PostgreSQL, Redis and MinIO health checks passed; isolated MinIO initialized private invoice and support buckets.
- [x] Controlled local load test passed: 6,189 requests/10 seconds, 618.9 req/s, 7.47 ms median, 12.97 ms p95, 18.34 ms p99, 0% errors.
- [x] Isolated PostgreSQL backup restored into `kisan_audit_restore_20261220`; essential table counts and 27 migrations verified.
- [x] Worker queues started against isolated Redis and graceful shutdown completed. Worker restart/retry behavior was not verified in this run.
- [x] GitHub Actions run [#21](https://github.com/nachiketdeore011/Kisan/actions/runs/50621485133) passed on commit `91630a0ce0807858f23834c07cdd5c68ac0b067d`.
- [ ] Current local browser workflow tests and documentation changes have not yet been verified by a new GitHub Actions run.
- [ ] Full `pnpm dev` orchestration was not run because the default web port was occupied; API readiness, alternate-port web startup and worker lifecycle were tested separately.
- [x] Windows frozen install passed outside OneDrive. The original OneDrive file-lock cause remains unverified; safe manual steps are in [local-setup.md](./local-setup.md).
- [ ] Dependency audit is clean. Current online audit reports three moderate transitive `stream-json` advisories; remediation is documented in [security-review.md](../security/security-review.md).

## External release blockers

- [ ] Final company name, domain, brand assets and contact information verified.
- [ ] Production HTTPS and CORS configuration verified.
- [ ] Payment gateway sandbox credentials supplied and signed webhook/transaction tests completed.
- [ ] Email, SMS and WhatsApp providers configured and delivery tested, or explicitly disabled.
- [ ] Company legal details and GSTIN supplied.
- [ ] Chartered Accountant has approved HSN classifications and GST treatment.
- [ ] Privacy, terms and refund/return policies approved.
- [ ] English, Marathi and Hindi content reviewed.
- [ ] Authenticated admin/customer workflows and manual assistive-technology accessibility review completed.

## Release classification

**LOCAL TESTING READY — conditional.** Local checks and the remediation CI run pass,
but the online dependency audit has three moderate findings, and external/legal/
provider and manual accessibility verification remain open. This checklist does
not approve staging or production deployment.
