# Test Strategy and Results

## Executed verification

All local commands below ran from the non-OneDrive checkout at `C:\dev\Kisan`.
The API E2E and load tests used the isolated PostgreSQL database
`kisan_task40_verify`; payment, email, SMS and WhatsApp providers were set to
mock mode.

| Command                                     | Result                                                                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install --frozen-lockfile`            | Passed; lockfile unchanged.                                                                                                  |
| `pnpm env:check`                            | Exited 0 with a notice that no `.env` exists; no configured application values were validated.                               |
| `pnpm db:generate`                          | Passed; Prisma Client generated.                                                                                             |
| `pnpm db:validate`                          | Passed.                                                                                                                      |
| `pnpm db:migrate:deploy`                    | Passed; all 27 migrations applied to the fresh isolated database.                                                            |
| `pnpm lint`                                 | Passed.                                                                                                                      |
| `pnpm typecheck`                            | Passed.                                                                                                                      |
| `pnpm test`                                 | Passed: API 42 suites/146 tests, web 7 tests, contracts 2 tests, worker 8 tests.                                             |
| `pnpm build`                                | Passed for all workspace packages and apps.                                                                                  |
| `pnpm --filter @kisan/web test:e2e:install` | Passed on Windows.                                                                                                           |
| `pnpm test:e2e:api`                         | Passed: 18 suites/60 tests on `kisan_task40_verify`.                                                                         |
| `pnpm test:e2e:web`                         | Passed: 54 Playwright tests, including 34 axe route scans.                                                                   |
| `pnpm test:load`                            | Passed: 10 seconds, 5 concurrent users, 4,307 requests, 430.7 req/s, median 10.88 ms, p95 16.82 ms, p99 21.66 ms, 0% errors. |
| `pnpm audit`                                | Executed online; exited 1 because three moderate `stream-json` advisories remain.                                            |
| `pnpm audit --audit-level=high`             | Passed its configured threshold while reporting the same three moderate advisories.                                          |

PostgreSQL, Redis and MinIO reported healthy in Docker Compose. The API
readiness endpoint returned HTTP 200. MinIO contained the expected private
business, invoice and support buckets. These checks used local test
infrastructure, not production services.

## Browser and accessibility coverage

Playwright ran against the built storefront and isolated local API. The suite
covers the home page, catalogue, mocked product details, search, cart, checkout,
customer account, contact, offers, B2B portal routes, and admin routes. It also
checks product search/sort keyboard operation and the selected state of product
pack choices.

axe-core 4.14.1 scanned 34 routes with WCAG 2 A/AA, 2.1 A/AA and 2.2 AA rule
tags: **0 violations**. Route-level JSON reports are generated under
`apps/web/test-results/axe/` and uploaded as the Playwright CI artifact.
The checked-in summary is [accessibility-results.json](./accessibility-results.json).

Responsive checks covered 13 routes at 375px, 768px and 1440px with no
horizontal overflow. Admin and authenticated customer/B2B routes were scanned
in their unauthenticated state; no authentication checks were bypassed. The
product-detail route used an isolated mock fixture. These automated checks do
not establish WCAG conformance and do not replace manual keyboard, screen
reader, focus, contrast-in-context, or assistive-technology review. Authenticated
admin dashboards and live provider-backed flows remain unverified.

## Dependency audit

The current online audit reports three moderate advisories for transitive
`stream-json@1.9.1`, pulled by direct API dependency `minio@8.0.7` (which
declares `stream-json@^1.8.0`). The advisories are GHSA-528h-pc64-c93x,
GHSA-hqr4-qq8f-hg3x and GHSA-mjw6-4jj6-33hc; the patched range is `>=3.6.0`.
That is a major-version change outside MinIO's declared range. A prior forced
3.x override broke MinIO's `stream-json/jsonl/Parser.js` integration, so no
override or suppression is applied. The audit is **not clean**; re-evaluate
when MinIO publishes a compatible dependency update.

## CI status and external limitations

GitHub Actions run [#19](https://github.com/nachiketdeore011/Kisan/actions/runs/50615289508)
failed only at **Playwright E2E tests**: axe found the unnamed product sorting
select (`select-name`) on `/products`. The sorting control now has an associated
label, and the expanded local Playwright suite passes. The remediation commit
`0e64b24234eacbc62d5221fbf5a83936aff7ba86` passed all steps in
[GitHub Actions run #20](https://github.com/nachiketdeore011/Kisan/actions/runs/50620837392),
including API E2E, the audit threshold, build, controlled load test, Playwright
and artifact upload.

No live payment transaction, webhook, email, SMS or WhatsApp delivery was
performed. Company/legal details, CA-approved GST/HSN configuration, final
domain/brand and approved customer policies remain external blockers.

## Controlled load command

```powershell
$env:LOAD_TEST_BASE_URL="http://127.0.0.1:4000"
$env:LOAD_TEST_DURATION_SECONDS="10"
$env:LOAD_TEST_CONCURRENT_USERS="5"
pnpm test:load
```

The measured figures are a local CI-like baseline only, not a production
capacity claim. The load script exercises readiness and catalogue-category
endpoints, not payment or messaging providers.
