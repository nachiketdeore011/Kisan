# Local Setup

1. Copy `.env.example` to `.env` and configure `apps/api/.env` if needed.
2. Run `pnpm env:check`.
3. Start infrastructure with `pnpm infra:up`.
4. Run `pnpm db:generate`, `pnpm db:validate`, and `pnpm db:migrate:deploy`.
5. Start the API with `pnpm dev:api`.
6. Start the worker with `pnpm dev:worker`.
7. Start the storefront with `pnpm dev:web`.

## Windows and OneDrive installation

The frozen install succeeded from the non-OneDrive clone at `C:\dev\Kisan` on
2026-12-20. The original OneDrive checkout's file-sharing violation was not
reproduced here, so the exact process or handle that caused it remains
unverified. Do not treat the non-OneDrive install as proof that the OneDrive
checkout is repaired.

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
