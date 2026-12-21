# KISAN Natural Foods

Company-owned direct-to-consumer (D2C) and B2B e-commerce platform for premium Indian natural pantry essentials—cold-pressed oils, organic jaggery (Sendriya Gul), Himalayan pink salt, cow ghee, and allied staples.

> This is a **single-company** storefront. Our company is the sole seller; there is no multi-vendor marketplace functionality. Mineral products such as pink salt are not automatically labelled organic.

## Prerequisites

- **Node.js**: `>=24.11.0`
- **pnpm**: `>=12.0.0`
- **Docker Desktop**: Required for local PostgreSQL, Redis, and MinIO containers

## Repository Organization

See [docs/project-structure.md](./docs/project-structure.md) for full details on every workspace and folder.

- `apps/web` (`@kisan/web`) — Next.js App Router storefront & unified admin console
- `apps/api` (`@kisan/api`) — NestJS modular monolith API backend (`/api/v1`)
- `apps/worker` (`@kisan/worker`) — BullMQ background worker daemon
- `packages/contracts`, `packages/config`, `packages/ui`, `packages/shared`

## Fresh Checkout Setup

1. **Install dependencies:**
   ```bash
   pnpm install --frozen-lockfile
   ```

2. **Create local `.env` files (never commit real `.env` files or secrets).**
   The API package has no separate environment template; copy the root template
   to both locations so commands launched from `apps/api` load the same
   development configuration.

   **PowerShell:**
   ```powershell
   if (-not (Test-Path .env)) { Copy-Item .env.example .env }
   if (-not (Test-Path apps/api/.env)) { Copy-Item .env.example apps/api/.env }
   ```

   **Bash/macOS/Linux:**
   ```bash
   test -e .env || cp .env.example .env
   test -e apps/api/.env || cp .env.example apps/api/.env
   ```

3. **Generate a secure `AUTH_TOKEN_SECRET` (minimum 32 characters):**
   ```bash
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
   ```
   Paste the generated value into `AUTH_TOKEN_SECRET=...` inside both `.env`
   and `apps/api/.env`. The API package loads its own `.env` when run from its
   workspace directory.

4. **Validate Node.js version & environment configuration (never prints secret values):**
   ```bash
   pnpm env:check
   ```

5. **Start local PostgreSQL, Redis, and MinIO via Docker Compose:**
   ```bash
   pnpm infra:up
   ```

6. **Generate Prisma client, validate schema, and apply committed migrations:**
   ```bash
   pnpm db:generate
   pnpm db:validate
   pnpm db:migrate:deploy
   ```

7. **Build packages & apps (required before running `bootstrap:admin` or production worker):**
   ```bash
   pnpm build
   ```

## Bootstrap the First `MAIN_ADMIN` Account (CLI Only)

There is no public admin registration endpoint and no hardcoded default credentials. Supply credentials explicitly in your shell session (never commit them):

**PowerShell:**
```powershell
$env:BOOTSTRAP_ADMIN_EMAIL="admin@yourcompany.local"
$env:BOOTSTRAP_ADMIN_MOBILE="+919876543210"
$env:BOOTSTRAP_ADMIN_NAME="Main Administrator"
$env:BOOTSTRAP_ADMIN_EMPLOYEE_REF="EMP-001"
$env:BOOTSTRAP_ADMIN_PASSWORD="<strong-12+-char-password>"
pnpm bootstrap:admin
```

**Bash/macOS/Linux:**
```bash
BOOTSTRAP_ADMIN_EMAIL="admin@yourcompany.local" \
BOOTSTRAP_ADMIN_MOBILE="+919876543210" \
BOOTSTRAP_ADMIN_NAME="Main Administrator" \
BOOTSTRAP_ADMIN_EMPLOYEE_REF="EMP-001" \
BOOTSTRAP_ADMIN_PASSWORD="<strong-12+-char-password>" \
pnpm bootstrap:admin
```

- **Idempotency:** Re-running with the same `BOOTSTRAP_ADMIN_EMAIL` syncs `MAIN_ADMIN` role permissions without creating a duplicate account.
- **Safety guard:** Refuses to create a second `MAIN_ADMIN` account unless `BOOTSTRAP_ALLOW_ADDITIONAL_ADMIN=true` is explicitly set during a controlled recovery procedure.
- **Recovery:** If locked out, run the command with the existing admin's email after clearing `failed_login_attempts`/`locked_until` directly in PostgreSQL, or explicitly set `BOOTSTRAP_ALLOW_ADDITIONAL_ADMIN=true` to provision a replacement admin and then revoke the old user role.

## API URL Standard

- `NEXT_PUBLIC_API_URL` must be configured as the backend **origin only** (e.g. `http://localhost:4000`).
- All frontend clients (`business-api.ts`, `commerce-api.ts`, `promotion-api.ts`) route through `apps/web/src/lib/api-url.ts` (`buildApiUrl`), guaranteeing **exact single `/api/v1` prefix** with no `/api/v1/api/v1` duplication.

## Authentication, Sessions & Notification Providers

See [docs/architecture/phase-2-auth-and-notifications.md](./docs/architecture/phase-2-auth-and-notifications.md) for:
- OTP authentication lifecycle, rate limiting, and `AUTH_EXPOSE_DEV_OTP` production guard
- Rotating refresh tokens, reuse detection, `HttpOnly` cookie + CSRF double-submit flow, and frontend single-flight refresh (`apps/web/src/lib/auth-session.ts`)
- Email/SMS/WhatsApp provider adapter registry (`MOCK` forbidden in production; defaults to `UNCONFIGURED` until vendor credentials are wired)
- Authenticated delivery receipt webhooks (`POST /api/v1/webhooks/notifications/:provider`)
- Business notification event catalog (`en`/`mr`/`hi` templates) and troubleshooting

## Running Locally

For a standard development session, start the API, worker, and web application
together with `pnpm dev` after infrastructure and database setup. The root
command starts each workspace's existing development script in parallel.

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the API, worker, and storefront together |
| `pnpm dev:api` | Start NestJS API (`http://localhost:4000/api/v1`) |
| `pnpm dev:web` | Start Next.js storefront (default: `http://localhost:3000`) |
| `pnpm dev:worker` | Auto-builds missing `@kisan/api` / worker artifacts, then runs `tsc --watch` + `node --watch` |
| `pnpm --filter @kisan/worker start:prod` | Start compiled production worker daemon |
| `pnpm db:health` | Check API readiness endpoint (`/api/v1/health/readiness`) |

Next.js respects the standard `PORT` environment variable. If port 3000 is
already occupied, run the storefront on port 3001:

**PowerShell:**
```powershell
$env:PORT = "3001"
pnpm dev:web
```

**Bash/macOS/Linux:**
```bash
PORT=3001 pnpm dev:web
```

Local service ports are PostgreSQL `5432`, Redis `6379`, MinIO API `9000`,
MinIO console `9001`, and API `4000`. The storefront uses `3000` by default
or the configured `PORT`. To stop application processes, press `Ctrl+C` in
the terminal running `pnpm dev`; stop only local infrastructure with
`pnpm infra:down`. This stops containers without deleting their persistent
Docker volumes.

No default company, product, customer, or business records are seeded. Use
verified company/product information for local development; automated tests
create clearly synthetic fixtures in isolated test databases.

## Testing & Playwright E2E

```bash
# Unit tests (API, worker, web API URL builder)
pnpm test

# Install Chromium for Playwright (one-time)
pnpm --filter @kisan/web test:e2e:install

# Run frontend Playwright E2E tests (builds & starts Next.js automatically)
pnpm test:e2e:web

# Run backend Supertest E2E tests (requires PostgreSQL, Redis, MinIO running)
pnpm test:e2e:api
```

## Release Readiness

Phase 4 operational and release documentation is maintained under:

- [Local setup](./docs/operations/local-setup.md)
- [Backup and restore](./docs/operations/backup-and-restore.md)
- [Troubleshooting](./docs/operations/troubleshooting.md)
- [Release readiness checklist](./docs/operations/release-readiness-checklist.md)
- [Security review](./docs/security/security-review.md)
- [Test strategy and results](./docs/testing/test-strategy-and-results.md)
- [External integrations](./docs/operations/external-integrations.md)
- [Final architecture](./docs/architecture/final-architecture.md)
