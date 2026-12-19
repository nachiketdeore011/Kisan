# Local Setup

1. Copy `.env.example` to `.env` and configure `apps/api/.env` if needed.
2. Run `pnpm env:check`.
3. Start infrastructure with `pnpm infra:up`.
4. Run `pnpm db:generate`, `pnpm db:validate`, and `pnpm db:migrate:deploy`.
5. Start the API with `pnpm dev:api`.
6. Start the worker with `pnpm dev:worker`.
7. Start the storefront with `pnpm dev:web`.

PostgreSQL, Redis and MinIO bind to localhost by default. Do not commit `.env` files or real credentials.
