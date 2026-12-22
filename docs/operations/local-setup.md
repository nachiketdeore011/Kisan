# Local Setup

## First-time setup (PowerShell)

From the repository root:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path apps/api/.env)) { Copy-Item .env.example apps/api/.env }
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Set the generated value as `AUTH_TOKEN_SECRET` in both `.env` files, then run:

```powershell
pnpm env:check
pnpm install --frozen-lockfile
pnpm infra:up
pnpm db:generate
pnpm db:validate
pnpm db:migrate:deploy
pnpm build
```

No development seed script or default business/product records are provided.
Use verified company data for actual catalogue entries; automated tests use
synthetic fixtures in isolated databases.

## Normal development

Start all app processes in one terminal:

```powershell
pnpm dev
```

Or run separately with `pnpm dev:api`, `pnpm dev:worker`, and `pnpm dev:web`.
The storefront uses Next.js's default port 3000 and respects the standard
`PORT` environment variable. If another application (for example Grafana)
already uses port 3000, start the storefront on 3001:

```powershell
$env:PORT = "3001"
pnpm dev:web
```

For Bash/macOS/Linux:

```bash
PORT=3001 pnpm dev:web
```

The storefront is then at `http://localhost:3001`; otherwise it is at
`http://localhost:3000`. API at `http://localhost:4000/api/v1`,
PostgreSQL at `localhost:5432`, Redis at `localhost:6379`, MinIO API at
`http://localhost:9000`, and MinIO console at `http://localhost:9001`.
API readiness is `http://localhost:4000/api/v1/health/readiness`.

Bootstrap the first admin only after migrations and build, using the
environment-variable instructions in the repository README. Stop app processes
with `Ctrl+C`; stop infrastructure with `pnpm infra:down`. This preserves
Docker volumes. Do not use `docker compose down -v` for routine shutdown.

## Windows and OneDrive installation

The frozen install succeeded from the non-OneDrive clone at `C:\dev\Kisan` on
2026-12-20. The original OneDrive checkout's file-sharing violation was not
reproduced here, so the exact process or handle that caused it remains
unverified. Do not treat the non-OneDrive install as proof that the OneDrive
checkout is repaired.

During the 2026-12-20 verification, frozen installation in the OneDrive
checkout failed with Windows `os error 32` while importing files beneath
`node_modules/.pnpm/next@16.5.2...`. The blocked targets were Next.js route
helpers and a build polyfill declaration. A process listing found no active
`pnpm` process or project Node process, while VS Code and OneDrive were running.
Windows `openfiles` could not enumerate local handles because its system-wide
object-list feature was disabled, so the exact owner of the file lock could
not be proven. The same lockfile installed successfully in `C:\dev\Kisan`;
the lockfile itself was unchanged.

If `pnpm install --frozen-lockfile` reports `os error 32` under
`node_modules/.pnpm`, first close VS Code windows that have the checkout open
and pause OneDrive sync for the checkout. Inspect candidate processes without
stopping unrelated applications:

```powershell
$processes = Get-CimInstance Win32_Process |
  Where-Object { $_.Name -match '^(node|pnpm|Code|OneDrive|Antigravity)(\.exe)?$' }
$processes | Select-Object ProcessId,Name,ExecutablePath
$processes |
  Where-Object { $_.CommandLine -match '\\KISAN(\\|$)' } |
  Select-Object ProcessId,Name,ExecutablePath,CommandLine
```

Review command lines locally; do not paste them into tickets or chats because
they may contain arguments you consider private. Close applications normally.
Only if a `node.exe` or `pnpm` process is confirmed to belong to this checkout
and is no longer doing work, stop that specific process by its verified PID:

```powershell
Stop-Process -Id <verified-process-id>
```

Do not terminate processes by name, delete active dependency files, or stop
unrelated services. The reliable workaround is to clone into a local,
non-synchronized directory (use a destination that does not already exist):

```powershell
New-Item -ItemType Directory -Force -Path C:\dev
git clone https://github.com/nachiketdeore011/Kisan.git C:\dev\Kisan
Set-Location C:\dev\Kisan
pnpm install --frozen-lockfile
pnpm env:check
pnpm db:generate
pnpm db:validate
```

The clean clone's frozen install passed in this environment. If another
application continues holding local dependency files, close it normally and
retry; do not remove the original checkout until the new clone is verified.

PostgreSQL, Redis and MinIO bind to localhost by default. Do not commit `.env` files or real credentials.
