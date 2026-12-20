# Phase 4 Final Engineering Report

**Verification date:** 2026-12-20
**Workspace:** `C:\dev\Kisan` (non-OneDrive clone)
**Current classification:** **LOCAL TESTING READY — conditional**
**Latest successful CI run:** [#22](https://github.com/nachiketdeore011/Kisan/actions/runs/50624192795)
**CI commit:** `06462316ef7fcdca852291090ef93084796bb699`

## Executive summary

GitHub Actions run #22 passed on commit `0646231`. Local
verification in the non-OneDrive clone passed workspace lint, typecheck, unit
tests, build, 18 API E2E suites/60 tests, and an expanded Playwright suite of
59 tests. A repeat browser run found and fixed a 4.44:1 contrast issue in the
empty-orders message. The browser suite includes five new mocked UI workflow
tests; CI completed API E2E, dependency audit threshold, controlled load,
Chromium installation, browser E2E and artifact upload successfully.

The online dependency audit is not clean: three moderate transitive
`stream-json` advisories remain. OneDrive installation previously failed with
Windows `os error 32`; the process owning the handle could not be identified.
No live payment or messaging providers, production data, or legal/tax
configuration were used. No production deployment is approved.

## Verification results

| Verification area | Exact command/check | Executed | Actual result | Failure/root cause and fix | Remaining blocker |
| --- | --- | --- | --- | --- | --- |
| Frozen install outside OneDrive | `pnpm install --frozen-lockfile` | Yes | Passed in `C:\dev\Kisan`; lockfile unchanged. | Confirms clean clone install only. | OneDrive file-lock owner not identified. |
| Windows OneDrive lock | Process listing and `openfiles` handle check | Yes | Install failed with Windows `os error 32` on files under `node_modules/.pnpm/next@16.5.2...`. No project pnpm/Node process was found; VS Code and OneDrive were running. | `openfiles` could not enumerate local handles because system-wide object-list tracking was disabled. The exact process/handle remains unverified. | Manual user verification in a non-OneDrive checkout remains recommended. |
| Environment validation | `pnpm env:check` | Yes | Exited 0 in the clean clone with no `.env`, so configured application values were not validated. Existing OneDrive environment check warned that `AUTH_TOKEN_SECRET` was missing. | Documentation now safely copies the root `.env.example` to both root and `apps/api/.env`; no API-specific example file exists. | Supply local configuration and verify `AUTH_TOKEN_SECRET` before authenticated use. |
| Prisma | `pnpm db:generate`, `pnpm db:validate`, `pnpm db:migrate:deploy` | Yes | Generation and validation passed; all 27 migrations applied to fresh isolated database `kisan_audit_20261220`. | No development/business database used. | None for local migration verification. |
| Lint/typecheck | `pnpm lint`, `pnpm typecheck` | Yes | Both passed. | None. | New docs/test changes must be covered by CI. |
| Unit tests | `pnpm test` | Yes | Passed: API 42 suites/146 tests, web 7, contracts 2, worker 8. | None. | None in the executed suite. |
| Workspace build | `pnpm build` | Yes | Passed for all workspace packages and apps. | None. | None in the executed build. |
| API E2E | `pnpm test:e2e:api` | Yes | 18 suites/60 tests passed with isolated services and mock providers. | No live charges or messages. | Provider sandbox and webhook testing remain open. |
| Browser E2E | `pnpm --filter @kisan/web test:e2e:install`; `pnpm test:e2e:web` | Yes | Chromium installation passed; 59 Playwright tests passed. | Five new tests cover mocked customer OTP/address, coupon/cart, checkout summary/order placement, admin login/dashboard, and B2B application flows. | These five UI tests mock API responses; not authenticated browser sessions against the live API. Pending CI verification for this change. |
| Accessibility | Playwright axe scan | Yes | 34 routes, zero reported violations across axe-core 4.14.1 WCAG 2 A/AA, 2.1 A/AA, and 2.2 AA-tagged rules. | Rerun found `/orders` empty-state text at 4.44:1 contrast; changed `text-stone-500` to `text-stone-600`, then all 59 browser tests passed. | Automated scans do not establish WCAG conformance; manual screen reader, keyboard/focus and authenticated-state review remain open. |
| Responsive UI | Playwright viewport checks | Yes | 13 routes at 375px, 768px and 1440px with no horizontal overflow. | — | Not every route/state was tested at every viewport. |
| Dependency audit | `pnpm audit` | Yes, online | Exited 1 with three moderate transitive `stream-json@1.9.1` advisories via direct API dependency `minio@8.0.7`. | A forced major override broke MinIO's legacy parser import; no override or suppression was applied. | Wait for compatible upstream MinIO/dependency update and re-audit. |
| Audit severity threshold | `pnpm audit --audit-level=high` | Yes | Exited 0 but still reported the three moderate findings. | Threshold success is not a clean audit. | Moderate findings remain unresolved. |
| Controlled load | `pnpm test:load` (10s, 5 users) | Yes | 6,189 requests; 618.9 req/s; median 7.47 ms; p95 12.97 ms; p99 18.34 ms; 0% errors. | Measured only readiness/catalogue-category endpoints. | Local CI-like measurement, not production capacity evidence. |
| Docker services/API | Docker Compose health checks and API readiness | Yes | PostgreSQL, Redis and MinIO reported healthy; API readiness returned HTTP 200; isolated MinIO initialized private invoice/support buckets. | Existing shared Compose services were left running to avoid interrupting user processes. | Container restart/persistence was not tested. |
| Worker lifecycle | Worker daemon startup and exported `shutdown()` | Yes | Queues started against isolated Redis; worker and Prisma shut down cleanly. | — | Restart persistence/retry behavior was not verified in this run. |
| Backup/restore | Isolated PostgreSQL backup and separate restore | Yes | Restored into `kisan_audit_restore_20261220`; users 55, orders 42, payments 36, invoices 15, credit notes 8, payment history 9; 27 migrations. | Separate databases used; no business database overwritten. | None for this isolated rehearsal. |
| Full dev orchestration | `pnpm dev` | No | Not run. Web returned HTTP 200 on alternate port 3112; Playwright server ran on 3113 because port 3000 was occupied; API readiness and worker lifecycle were checked separately. | Default-port conflict. | Verify `pnpm dev` with free default ports. |
| Latest verified CI | GitHub Actions run #22 | Yes | Successful on commit `06462316ef7fcdca852291090ef93084796bb699`; all workflow steps passed, including API E2E, audit threshold, build, controlled load, Playwright and artifact upload. | Moderate advisories remain visible despite the high-severity threshold passing. | None for this CI run; provider and dependency limitations remain. |

## Previous CI failure and remediation

The earlier GitHub Actions run [#19](https://github.com/nachiketdeore011/Kisan/actions/runs/50615289508)
failed in job `verify`, step `Playwright E2E tests`. axe reported a
`select-name` violation because the product sorting `<select>` on `/products`
had no accessible name. The select received an associated label, alongside
other labels/landmark/contrast corrections. Remediation commit
`0e64b24234eacbc62d5221fbf5a83936aff7ba86` passed run
[#20](https://github.com/nachiketdeore011/Kisan/actions/runs/50620837392).
Run #21 passed on the following documentation commit. Run #22 passed on
`06462316ef7fcdca852291090ef93084796bb699` with the new browser workflows,
the API E2E suite, audit threshold, load test, build and artifact upload.

## Dependency audit details

The online audit reports three moderate advisories affecting transitive
`stream-json@1.9.1`, pulled by direct API dependency `minio@8.0.7`. MinIO
declares `stream-json@^1.8.0`; advisory fixed versions are `>=3.6.0`, outside
that declared major range. A prior forced 3.x override broke MinIO's
`stream-json/jsonl/Parser.js` integration. No override or suppression was
introduced, and the lockfile was not changed to conceal the findings.

## Accessibility limitations and external blockers

axe-core scanned rendered routes, but customer, B2B and admin pages were
scanned in unauthenticated states. The product-detail route used mocked test
data. Authenticated admin/customer workflows, screen-reader behavior, manual
keyboard/focus review and assistive-technology testing remain open. Do not
claim WCAG conformance from automated checks.

Still unverified: payment gateway sandbox credentials and signed webhooks;
email/SMS/WhatsApp credentials and delivery; CA-approved GST/HSN/tax
configuration; legal company information; approved privacy, terms and refund
policies; final domain and brand; production HTTPS/CORS; and translated
content. Mock providers must not be activated in production.

## Changed files in this verification update

- `apps/web/e2e/workflows.spec.ts`: five mocked customer/checkout/admin/B2B UI
  workflow tests.
- `apps/web/src/app/orders/page.tsx`: improve empty-state text contrast after
  the repeat axe run identified the failing state.
- `README.md` and `docs/operations/local-setup.md`: corrected absent API
  template instructions and documented safe local setup/start/shutdown steps.
- Payment documentation: corrected descriptions of implemented provider
  adapters and the still-unverified live provider setup.
- Testing, security and release documents: updated with measured local
  evidence, remaining audit findings and honest verification limitations.

## Release decision

**LOCAL TESTING READY — conditional.** Local unit, build, API E2E, browser,
accessibility, backup/restore and controlled-load checks passed. Three moderate
dependency advisories remain, the OneDrive file-lock owner is unknown, and the
complete `pnpm dev` orchestration was not run. External/legal/provider and
manual accessibility checks remain open. Staging and production approval are
not supported.
