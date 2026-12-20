# Local Setup

1. Copy `.env.example` to `.env` and configure `apps/api/.env` if needed.
2. Run `pnpm env:check`.
3. Start infrastructure with `pnpm infra:up`.
4. Run `pnpm db:generate`, `pnpm db:validate`, and `pnpm db:migrate:deploy`.
5. Start the API with `pnpm dev:api`.
6. Start the worker with `pnpm dev:worker`.
7. Start the storefront with `pnpm dev:web`.

## Windows and OneDrive installation

If `pnpm install --frozen-lockfile` reports `os error 32` while importing into
`node_modules/.pnpm`, stop overlapping package-manager commands and close active
processes that have open handles to the repository:

```powershell
Get-CimInstance Win32_Process |
  Where-Object { $_.Name -match 'pnpm|node|Code|OneDrive' } |
  Select-Object ProcessId,Name,ExecutablePath
```

Do not delete active dependency files or stop unrelated shared services blindly.
The reliable workaround is to use a local, non-synchronized directory:

```powershell
New-Item -ItemType Directory -Force -Path C:\dev
git clone https://github.com/nachiketdeore011/Kisan.git C:\dev\Kisan
Set-Location C:\dev\Kisan
pnpm install --frozen-lockfile
pnpm env:check
pnpm db:generate
pnpm db:validate
```

The non-OneDrive clone avoids repository and `node_modules` synchronization locks.
Use a separate pnpm store or VS Code process if Windows Defender or another
application continues holding the local dependency files.

PostgreSQL, Redis and MinIO bind to localhost by default. Do not commit `.env` files or real credentials.
