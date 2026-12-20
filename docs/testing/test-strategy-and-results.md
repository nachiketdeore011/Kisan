# Test Strategy and Results

## Automated checks

- Unit and service tests live alongside API, worker and web packages.
- API E2E tests cover identity, commerce, payments, refunds, invoices, credit notes, fulfilment, support and notifications.
- Playwright E2E tests cover the storefront and major public/admin flows.
- A repository load script provides a modest local latency and error-rate baseline.
- Playwright coverage includes public homepage and portal routes plus a responsive/axe accessibility test.
- Playwright local result: 19 tests passed, including axe WCAG A/AA tag checks and 375px/768px/1440px overflow checks.
- Saved axe report: [accessibility-results.json](./accessibility-results.json). Automated violations: 0 on `/`, `/products`, `/search`, `/cart`, `/checkout`, `/account`, and `/admin`. Manual WCAG review remains required.
- API E2E local result: 18 suites and 60 tests passed on a fresh isolated PostgreSQL database.
- Load local result: 5,061 requests in 10 seconds at 5 concurrent users, 506.1 RPS, median 8.92 ms, p95 15.55 ms, p99 26.75 ms, 0% errors.

## Current executed API result

The latest complete API unit run passed 42 suites and 146 tests. Prisma generation and validation passed. API build, API lint and API typecheck passed.

A short local load probe passed 3,456 requests over 10 seconds at 5 concurrent users with 0% errors.

The latest online `pnpm audit` reports no known vulnerabilities.

No external provider transaction, live SMS, live email or live WhatsApp operation was performed.

## Load test command

```powershell
$env:LOAD_TEST_BASE_URL="http://127.0.0.1:4000"
$env:LOAD_TEST_DURATION_SECONDS="30"
$env:LOAD_TEST_CONCURRENT_USERS="5"
pnpm test:load
```

The load script does not test live payment or notification providers.
