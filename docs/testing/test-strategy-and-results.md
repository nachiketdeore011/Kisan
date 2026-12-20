# Test Strategy and Results

## Executed verification

Verification ran from the non-OneDrive checkout at `C:\dev\Kisan` on
2026-12-20. API E2E, worker and load checks used isolated PostgreSQL database
`kisan_audit_20261220`, dedicated Redis and ephemeral MinIO test services,
synthetic test identities, and mock payment/notification providers.

| Command                                     | Result |
| ------------------------------------------- | --- |
| `pnpm install --frozen-lockfile`            | Passed in `C:\dev\Kisan`; lockfile unchanged. The OneDrive checkout failed with Windows `os error 32` on files under `node_modules/.pnpm`; the locking process could not be identified. |
| `pnpm env:check`                            | Exited 0 in `C:\dev\Kisan` with no `.env`, so configured values were not validated. The OneDrive environment check warned that `AUTH_TOKEN_SECRET` is missing. |
| `pnpm db:generate`                          | Passed; Prisma Client generated. |
| `pnpm db:validate`                          | Passed. |
| `pnpm db:migrate:deploy`                    | Passed; all 27 migrations applied to fresh isolated database `kisan_audit_20261220`. |
| `pnpm lint`                                 | Passed. |
| `pnpm typecheck`                            | Passed. |
| `pnpm test`                                 | Passed: API 42 suites/146 tests, web 7 tests, contracts 2 tests, worker 8 tests. |
| `pnpm build`                                | Passed for all workspace packages and apps. |
| `pnpm --filter @kisan/web test:e2e:install` | Passed on Windows. |
| `pnpm test:e2e:api`                         | Passed: 18 suites/60 tests on `kisan_audit_20261220`. |
| `pnpm test:e2e:web`                         | Passed: 59 Playwright tests, including 34 axe route scans and five mocked customer/checkout/admin/B2B interaction workflows. |
| `pnpm test:load`                            | Passed: 10 seconds, 5 concurrent users, 6,189 requests, 618.9 req/s, median 7.47 ms, p95 12.97 ms, p99 18.34 ms, 0% errors. |
| `pnpm audit`                                | Executed online; exited 1 because three moderate `stream-json` advisories remain. |
| `pnpm audit --audit-level=high`             | Exited 0 at the configured threshold while still reporting the same three moderate advisories. |
| Worker runtime lifecycle                    | All worker queues started against isolated Redis; `shutdown()` closed workers and Prisma cleanly. |
| Backup/restore                               | Isolated DB backup restored into `kisan_audit_restore_20261220`; essential table counts and 27 migrations matched. |

Docker Compose PostgreSQL, Redis and MinIO reported healthy. The isolated API
readiness endpoint returned HTTP 200, and the ephemeral MinIO test service
initialized private invoice and support buckets. A Next.js development server
returned HTTP 200 on alternate port `3112`; the Playwright server ran on
`3113` because port `3000` was already occupied. The full `pnpm dev`
orchestration was not run against the occupied default ports.

The restored database contained users=55, orders=42, payments=36, invoices=15,
credit notes=8, payment status history=9, and 27 applied migrations. Backup
and restore used separate verification databases and did not touch `kisan_dev`
or other development databases.

## Browser and accessibility coverage

Playwright ran against the built storefront and isolated local API. The suite
covers the home page, catalogue, mocked product details, search, cart, checkout,
customer account, contact, offers, B2B portal routes, and admin routes. It also
checks product search/sort keyboard operation and the selected state of product
pack choices.

The five additional browser tests exercise customer OTP/address management,
coupon cart checkout, checkout summary/order placement, admin login/dashboard,
and business application submission using explicit Playwright API mocks. These
are UI integration simulations, not authenticated browser sessions against the
live local API. Real API workflows, including customer checkout, promotions,
admin authorization, payments/refunds, notifications, and B2B ordering, are
covered by the isolated API E2E suite. Live provider-backed flows remain
unverified.

axe-core 4.14.1 scanned 34 routes with WCAG 2 A/AA, 2.1 A/AA and 2.2 AA rule
tags: **0 violations**. Route-level JSON reports are generated under
`apps/web/test-results/axe/` and uploaded as the Playwright CI artifact.
The checked-in summary is [accessibility-results.json](./accessibility-results.json).
The rerun found a 4.44:1 contrast ratio for the empty-order message on `/orders`;
its text color was darkened, and all 59 browser tests then passed.

Responsive checks covered 13 routes at 375px, 768px and 1440px with no
horizontal overflow. Admin and authenticated customer/B2B routes were scanned
in their unauthenticated state; no authentication checks were bypassed. The
product-detail route used an isolated mock fixture. These automated checks do
not establish WCAG conformance and do not replace manual keyboard, screen
reader, focus, contrast-in-context, or assistive-technology review.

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

GitHub Actions run [#21](https://github.com/nachiketdeore011/Kisan/actions/runs/50621485133)
passed on commit `91630a0ce0807858f23834c07cdd5c68ac0b067d`. It predates the
five additional mocked browser workflow tests and current documentation
updates; this new work still requires a CI run before its browser coverage can
be claimed as CI-verified.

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
