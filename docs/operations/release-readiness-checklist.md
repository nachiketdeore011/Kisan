# Release Readiness Checklist

## Local and repository verification

- [x] `pnpm install --frozen-lockfile` passed in the non-OneDrive Windows clone at `C:\dev\Kisan`; the lockfile was unchanged.
- [ ] Environment configuration verified. `pnpm env:check` exited 0, but no `.env` existed, so no configured application values were validated.
- [x] Prisma client generation and schema validation passed.
- [x] All 27 migrations applied to a fresh isolated PostgreSQL database.
- [x] Workspace lint, typecheck, unit tests and full build passed.
- [x] API E2E passed locally: 18 suites/60 tests on `kisan_task40_verify`.
- [x] Playwright passed locally: 54 tests.
- [x] Automated axe scan passed with 0 violations on 34 routes; authenticated dashboard/manual accessibility review remains open.
- [x] Responsive checks passed on 13 routes at 375px, 768px and 1440px with no horizontal overflow.
- [x] Local PostgreSQL, Redis and MinIO health checks passed; private buckets were present.
- [x] Controlled local load test passed: 4,307 requests/10 seconds, 430.7 req/s, 10.88 ms median, 16.82 ms p95, 21.66 ms p99, 0% errors.
- [x] Prior isolated backup/restore rehearsal is recorded in the phase 4 report; it was not rerun for this verification.
- [x] GitHub Actions run [#20](https://github.com/nachiketdeore011/Kisan/actions/runs/50620837392) passed on commit `0e64b24234eacbc62d5221fbf5a83936aff7ba86`.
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
