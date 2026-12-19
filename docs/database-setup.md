# Database Setup (`PostgreSQL` + `Prisma 7`)

## 1. PostgreSQL Architecture

- **Engine:** PostgreSQL `17-alpine` (`docker-compose.yml`, service `postgres`, container `kisan-postgres`).
- **Persistence:** Named Docker volume `kisan_postgres_data` mounted at `/var/lib/postgresql/data`.
- **Network Exposure:** Bound strictly to `127.0.0.1:${POSTGRES_PORT:-5432}:5432` so local development tools and `apps/api` can connect without exposing PostgreSQL on public or LAN network interfaces.
- **Healthcheck:** `pg_isready -U ${POSTGRES_USER:-kisan} -d ${POSTGRES_DB:-kisan_dev}` runs every `10s`.

## 2. Prisma 7 Configuration

`apps/api` uses **Prisma ORM 7.10.1** following the official Prisma 7 architecture:

- **CLI Configuration ([`apps/api/prisma.config.ts`](../apps/api/prisma.config.ts)):** Defines schema path (`prisma/schema.prisma`), migrations directory (`prisma/migrations`), and loads `DATABASE_URL` via `env('DATABASE_URL')`.
- **Schema ([`apps/api/prisma/schema.prisma`](../apps/api/prisma/schema.prisma)):** Uses `provider = "postgresql"` (without `url` inside `datasource db`) and the `prisma-client` generator with `output = "../src/generated/prisma"` and `moduleFormat = "cjs"` to match NestJS's CommonJS runtime.
- **Driver Adapter:** Runtime connections use `@prisma/adapter-pg` backed by a managed `pg.Pool` inside `PrismaService`.

## 3. Environment Variables

Configure these in `.env` (copied from `.env.example` or `apps/api/.env.example`, never committed to Git):

| Variable                                              | Purpose                                                                                        | Example / Placeholder                                                          |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `NODE_ENV`                                            | Runtime environment (`development`, `test`, `staging`, `production`)                           | `development`                                                                  |
| `PORT` / `API_PORT`                                   | HTTP port for `@kisan/api` (`PORT` takes precedence if set)                                    | `4000`                                                                         |
| `DATABASE_URL`                                        | PostgreSQL connection URI used by Prisma CLI and `@prisma/adapter-pg`                          | `postgresql://kisan:kisan_dev_password@localhost:5432/kisan_dev?schema=public` |
| `DIRECT_URL`                                          | Not required for direct `@prisma/adapter-pg` connections; optional if using an external pooler | _(optional)_                                                                   |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | Credentials used by `docker-compose.yml` for local PostgreSQL initialization                   | `kisan` / `kisan_dev_password` / `kisan_dev`                                   |

In `staging` and `production`, `validateEnv` fails application startup if `DATABASE_URL` is missing or invalid.

## 4. Starting PostgreSQL Through Docker

Ensure Docker Desktop is running, then start PostgreSQL from the repository root:

```bash
docker compose up -d postgres
```

Verify container health:

```bash
docker compose ps
```

Stop PostgreSQL without deleting data volumes:

```bash
docker compose stop postgres
```

## 5. Connecting the NestJS Application

- [`DatabaseModule`](../apps/api/src/database/database.module.ts) is `@Global()` and provides a single [`PrismaService`](../apps/api/src/database/prisma.service.ts) and [`DatabaseHealthRepository`](../apps/api/src/database/database-health.repository.ts) across the entire backend.
- `PrismaService` calls `$connect()` during `onModuleInit()` and disconnects both Prisma (`$disconnect()`) and the `pg.Pool` (`pool.end()`) during `onModuleDestroy()`.
- Readiness endpoint `GET /api/v1/health/readiness` executes `SELECT 1` via `DatabaseHealthRepository` and returns HTTP `200` (`status: "ok"`) when PostgreSQL is reachable, or HTTP `503` (`status: "unavailable"`) without exposing credentials or connection details if PostgreSQL is down.

## 6. Running Prisma & Database Commands

Run from repository root (or inside `apps/api`):

- **Validate Prisma schema:** `pnpm db:validate` (`prisma validate`)
- **Generate Prisma Client:** `pnpm db:generate` (`prisma generate`)
- **Create/apply development migration:** `pnpm db:migrate:dev` (`prisma migrate dev`)
- **Check migration status:** `pnpm db:migrate:status` (`prisma migrate status`)
- **Apply pending migrations in CI/production:** `pnpm --filter @kisan/api prisma:migrate:deploy` (`prisma migrate deploy`)
- **Open Prisma Studio:** `pnpm db:studio` (`prisma studio`)
- **Check API readiness endpoint:** `pnpm db:health`

> Never use `prisma db push` or destructive resets (`prisma migrate reset`) against staging or production databases.

## 7. Troubleshooting

- **`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified`**: Docker Desktop is not running. Start Docker Desktop and wait for the Linux engine to report Ready before running `docker compose up -d postgres`.
- **`Can't reach database server at localhost:5432` / `ECONNREFUSED`**: Verify `kisan-postgres` is running and healthy (`docker compose ps`), and ensure `DATABASE_URL` matches `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, and `POSTGRES_PORT`.
- **`Missing generated Prisma Client` compile error**: Run `pnpm db:generate` so `apps/api/src/generated/prisma` is created before running `typecheck` or `build`.
- **Port `5432` already in use on host**: Change `POSTGRES_PORT` in `.env` (e.g., `5433`) and update `DATABASE_URL` accordingly.
