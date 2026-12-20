# Phase 4 Final Engineering Report

**Verification date:** 2026-12-20

**Workspace:** `C:\dev\Kisan` (non-OneDrive clone)

**Current classification:** **LOCAL TESTING READY — conditional**

**Latest successful CI run:** [#20](https://github.com/nachiketdeore011/Kisan/actions/runs/50620837392)

**CI commit:** `0e64b24234eacbc62d5221fbf5a83936aff7ba86`

## Executive summary

The original CI run #19 passed installation, environment checks, migrations,
builds, lint, typecheck, unit tests, API E2E, dependency threshold audit, API
startup and Chromium installation. It failed at the **Playwright E2E tests**
because axe reported the product sort `<select>` on `/products` had no
accessible name (`select-name`). The dropdown now has an explicit label. Local
verification also found and fixed additional unnamed controls, low-contrast
unauthenticated error text and a borderline inventory empty-state contrast.
The expanded local browser suite passed, and GitHub Actions run #20 completed
successfully on the remediation commit.

The current online dependency audit is not clean: three moderate transitive
`stream-json` advisories remain. External provider, legal, tax and company data
remain unverified. No production deployment is approved.

## Verification results

| Area / command                              | Executed                 | Actual result                                                                                                      | Failure, fix or remaining blocker                                          |
| ------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`            | Yes                      | Passed in `C:\dev\Kisan`; lockfile unchanged.                                                                      | The original OneDrive file-lock cause was not reproduced.                  |
| `pnpm env:check`                            | Yes                      | Exit 0; reported no `.env`.                                                                                        | No configured application values were validated.                           |
| `pnpm db:generate` / `pnpm db:validate`     | Yes                      | Both passed.                                                                                                       | None.                                                                      |
| `pnpm db:migrate:deploy`                    | Yes                      | 27 migrations applied to fresh isolated database `kisan_task40_verify`.                                            | No development or business database was used.                              |
| `pnpm lint` / `pnpm typecheck`              | Yes                      | Both passed.                                                                                                       | None.                                                                      |
| `pnpm test`                                 | Yes                      | API: 42 suites/146 tests; web: 7 tests; contracts: 2 tests; worker: 8 tests; all passed.                           | None.                                                                      |
| `pnpm build`                                | Yes                      | Full workspace build passed.                                                                                       | None.                                                                      |
| `pnpm --filter @kisan/web test:e2e:install` | Yes                      | Passed on Windows.                                                                                                 | CI still installs Chromium and OS dependencies on Ubuntu.                  |
| `pnpm test:e2e:api`                         | Yes                      | 18 suites/60 tests passed against `kisan_task40_verify`.                                                           | No live payment or messaging providers used.                               |
| `pnpm test:e2e:web`                         | Yes                      | 54 Playwright tests passed.                                                                                        | Authenticated admin workflows are not covered.                             |
| axe accessibility scan                      | Yes                      | 34 routes, zero reported violations.                                                                               | Automated checks are not WCAG conformance evidence; see limitations below. |
| Responsive checks                           | Yes                      | 13 routes at 375px, 768px and 1440px; no horizontal overflow.                                                      | Not every route/state was measured at every viewport.                      |
| `pnpm test:load`                            | Yes                      | 4,307 requests/10 seconds, 430.7 req/s, median 10.88 ms, p95 16.82 ms, p99 21.66 ms, 0% errors.                    | Local modest baseline only; not a production-capacity claim.               |
| `pnpm audit`                                | Yes, online              | Three moderate findings; command exited 1.                                                                         | `stream-json` compatibility limitation described below.                    |
| `pnpm audit --audit-level=high`             | Yes                      | Exit 0; still printed all three moderate findings.                                                                 | Threshold is not a clean audit or suppression of findings.                 |
| Docker services                             | Yes                      | PostgreSQL, Redis and MinIO reported healthy; API readiness returned HTTP 200; three private buckets were present. | Local containers only.                                                     |
| Backup/restore                              | Prior isolated rehearsal | Prior report records restore into a separate database and table counts.                                            | Not repeated for this verification.                                        |
| GitHub Actions run #19                      | Yes                      | Failed at Playwright E2E.                                                                                          | Fixed in `0e64b24`; see successful run #20.                                |
| GitHub Actions run #20                      | Yes                      | Successful on commit `0e64b24234eacbc62d5221fbf5a83936aff7ba86`; all workflow steps passed.                        | Three moderate dependency findings remain documented.                      |

The automated report is saved at
[accessibility-results.json](./accessibility-results.json); CI uploads generated
route reports and Playwright artifacts under `apps/web/test-results/`.

## CI failure and remediation

- Failed run: [GitHub Actions #19](https://github.com/nachiketdeore011/Kisan/actions/runs/50615289508)
- Job: `verify`
- Failed step: `Playwright E2E tests`
- Exact cause: axe `select-name` violation on the product sorting control on
  `/products`; the sort `<select>` had no associated accessible name.
- Fixes: explicit labels and IDs for form controls; `aria-pressed` for category
  and product-pack selections; one page-level main landmark rather than nested
  `main` elements; improved text contrast in B2B/promotions error banners and
  the inventory empty state.
- CI ordering: full build and the modest load test now run before Playwright.
  Run #19 stopped at Playwright, so its later build/load steps were skipped.
- Successful remediation run: [GitHub Actions #20](https://github.com/nachiketdeore011/Kisan/actions/runs/50620837392),
  commit `0e64b24234eacbc62d5221fbf5a83936aff7ba86`. GitHub reports the `verify`
  job and all steps successful, including API E2E, audit threshold, build,
  controlled load test, Playwright and artifact upload.

## Changed files

- `.github/workflows/ci.yml`: runs build and controlled load test before browser
  tests; preserves the existing service setup and uploads Playwright artifacts.
- `apps/web/e2e/accessibility.spec.ts`: expands axe coverage to 34 routes,
  includes isolated mocked product details, responsive checks and keyboard/
  selection-state assertions.
- `apps/web/playwright.config.ts`: uses isolated local port 3101 and avoids
  reusing arbitrary local servers; CI serves the prebuilt app.
- `apps/web/eslint.config.mjs`: excludes generated Playwright reports from
  source linting.
- Storefront, account, checkout, contact, B2B and admin pages: add associated
  labels/IDs, preserve single main landmark, and correct reported contrast.
- `docs/testing/accessibility-results.json` and the testing, security,
  operations and release documents: record executed evidence and limitations.

## Dependency audit findings

The online audit reports three moderate advisories affecting transitive
`stream-json@1.9.1`, pulled by direct API dependency `minio@8.0.7`. MinIO
declares `stream-json@^1.8.0`; advisory fixed versions are `>=3.6.0`, outside
that declared major range. A prior forced 3.x override broke MinIO's
`stream-json/jsonl/Parser.js` integration. No override or suppression was
introduced, and the lockfile was not changed to conceal the findings.

The currently audited three moderate findings do not reproduce the earlier
12-finding count. This is not a zero-vulnerability result; re-audit after a
compatible MinIO update.

## Accessibility limitations and external blockers

axe-core 4.14.1 scanned WCAG 2 A/AA, 2.1 A/AA and 2.2 AA tags. Customer,
B2B and admin routes were scanned in unauthenticated states. The product-detail
route used mocked test data. Authenticated admin/customer workflows, screen
reader behavior, manual keyboard/focus review and assistive-technology testing
remain open. Do not claim WCAG compliance from these scans.

Still unverified: payment gateway sandbox credentials and signed webhooks;
email/SMS/WhatsApp credentials and delivery; CA-approved GST/HSN/tax
configuration; legal company information; approved privacy, terms and refund
policies; final domain and brand; production HTTPS/CORS; and translated content.

The Windows OneDrive lock itself remains unverified. Frozen installation passed
in the non-OneDrive `C:\dev\Kisan` clone; the exact locking process/handle in the
original OneDrive checkout was not identified. Safe manual steps are in
[local-setup.md](../operations/local-setup.md).

## Release decision

**LOCAL TESTING READY — conditional.** Local checks and GitHub Actions run #20
passed. Three moderate dependency advisories remain, and external/legal/provider
and manual accessibility checks are outstanding. Staging and production
approval are not supported by this evidence.
