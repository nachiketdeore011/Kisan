# KISAN Natural Foods

Company-owned direct-to-consumer (D2C) e-commerce platform for premium Indian natural pantry essentials—cold-pressed oils, Sendriya Gul, Himalayan pink salt, A2 cow ghee, and allied staples.

> This is a **single-company** storefront. Our company is the sole seller; there is no multi-vendor marketplace functionality.

## Prerequisites

- **Node.js**: `>=24.11.0`
- **pnpm**: `>=12.0.0`
- **Docker Desktop**: Required for local PostgreSQL and Redis containers

## Repository Organization

See [docs/project-structure.md](./docs/project-structure.md) for full details on every workspace and folder.

- `apps/web` (`@kisan/web`) — Next.js storefront application
- `apps/api` (`@kisan/api`) — NestJS API backend
- `apps/worker` (`@kisan/worker`) — Background job worker
- `packages/contracts` (`@kisan/contracts`) — Shared API contracts and domain constants
- `packages/config` (`@kisan/config`) — Shared TypeScript, ESLint, and Prettier configurations
- `packages/ui` (`@kisan/ui`) — Shared UI design tokens and components
- `packages/shared` (`@kisan/shared`) — Preserved shared domain and INR currency utilities
- `infra/docker` — Docker infrastructure documentation and service configs
- `docs` — Architecture and project documentation
- `scripts` — Developer and environment check scripts

## Setup

1. Verify local runtime versions and environment readiness:
   ```bash
   pnpm env:check
   ```
2. Copy `.env.example` to `.env` (never commit `.env` or real credentials):
   ```bash
   cp .env.example .env
   ```
3. Install workspace dependencies:
   ```bash
   pnpm install
   ```

## Root Workspace Scripts

| Command               | Description                                                    |
| --------------------- | -------------------------------------------------------------- |
| `pnpm dev`            | Run `dev` scripts across `apps/*` in parallel                  |
| `pnpm dev:web`        | Start `@kisan/web` in development mode                         |
| `pnpm dev:api`        | Start `@kisan/api` in development mode                         |
| `pnpm dev:worker`     | Start `@kisan/worker` in watch mode                            |
| `pnpm build`          | Build all packages and apps in dependency order                |
| `pnpm build:packages` | Build only `packages/*`                                        |
| `pnpm build:apps`     | Build only `apps/*`                                            |
| `pnpm lint`           | Run ESLint across workspace packages                           |
| `pnpm lint:root`      | Run ESLint across the entire repository from root              |
| `pnpm typecheck`      | Run TypeScript type checks across configured workspaces        |
| `pnpm test`           | Run tests across configured workspaces                         |
| `pnpm format`         | Format repository files with Prettier                          |
| `pnpm format:check`   | Check formatting across the repository without modifying files |
| `pnpm env:check`      | Validate Node.js version and local `.env` presence             |
