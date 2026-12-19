# Project Structure — KISAN Natural Foods Monorepo

## Business Architecture

KISAN Natural Foods is a **single-company direct-to-consumer (D2C)** e-commerce platform for Indian natural pantry staples (cold-pressed oils, Sendriya Gul, Himalayan pink salt, A2 cow ghee, and allied natural foods). Our company is the sole seller; there are no third-party vendors, seller onboarding flows, or marketplace commission models.

## Monorepo Layout

```text
KISAN/
├── apps/
│   ├── web/            # Next.js + React + TypeScript storefront & admin UI (@kisan/web)
│   ├── api/            # NestJS + Prisma + Redis modular monolith API (@kisan/api)
│   └── worker/         # Async background job processor (@kisan/worker)
├── packages/
│   ├── contracts/      # Shared API contracts, DTO types, domain constants (@kisan/contracts)
│   ├── config/         # Shared TypeScript, ESLint, and Prettier configs (@kisan/config)
│   ├── ui/             # Shared UI design tokens and reusable components (@kisan/ui)
│   └── shared/         # Preserved early domain & currency utilities (@kisan/shared)
├── infra/
│   └── docker/         # Container definitions, Dockerfiles, and local infra docs
├── docs/               # Architecture decision records, structure guides, runbooks
├── scripts/            # Repository maintenance and environment verification scripts
├── .editorconfig       # Cross-editor formatting defaults (UTF-8, LF, 2 spaces)
├── .env.example        # Safe placeholder environment variables (never commit .env)
├── .gitattributes      # Line-ending normalization for Windows/Linux parity
├── .gitignore          # Exclusions for node_modules, .env*, build outputs, credentials
├── .npmrc              # Strict pnpm workspace resolution and peer settings
├── docker-compose.yml  # Local PostgreSQL and Redis service definitions
├── eslint.config.mjs   # Root ESLint flat configuration extending @kisan/config
├── package.json        # Root workspace scripts and shared monorepo dev tooling
├── pnpm-lock.yaml      # Deterministic pnpm lockfile
├── pnpm-workspace.yaml # Workspace package discovery (apps/*, packages/*)
├── prettier.config.mjs # Root Prettier configuration extending @kisan/config
└── tsconfig.base.json  # Root strict TypeScript compiler baseline
```

## Directory Responsibilities

### `apps/`

- **`apps/web` (`@kisan/web`)**: Customer-facing Next.js App Router storefront (`React 19`, `TypeScript` strict mode, `Tailwind CSS v4`). Consumes `@kisan/contracts` and `@kisan/ui`.
  - Structure:
    ```text
    apps/web/
    ├── src/
    │   ├── app/            # App Router layout, page, globals.css, loading, error, not-found
    │   ├── components/     # Reusable UI components (including configurable brand placeholder)
    │   ├── features/       # Domain feature modules (catalog, cart, checkout — upcoming)
    │   ├── hooks/          # Client-side React hooks
    │   ├── lib/            # Site configuration and utility helpers
    │   ├── styles/         # CSS design tokens (Option 3: Forest green, Warm ivory, Cream)
    │   └── types/          # Frontend TypeScript interfaces
    ├── public/             # Static public assets
    ├── .env.example        # Frontend environment and brand placeholder variables
    ├── eslint.config.mjs   # Next.js Core Web Vitals + TypeScript ESLint config
    ├── next.config.ts      # Next.js configuration
    ├── postcss.config.mjs  # Tailwind CSS v4 PostCSS plugin configuration
    ├── package.json        # @kisan/web manifest and scripts
    └── tsconfig.json       # Strict TypeScript config with @/* path aliases
    ```
  - Frontend commands (run from repository root):
    - `pnpm dev:web` (or `pnpm --filter @kisan/web dev`) — start local dev server on port `3000`
    - `pnpm --filter @kisan/web build` — build production bundle
    - `pnpm --filter @kisan/web start` — serve production build on port `3000`
    - `pnpm --filter @kisan/web typecheck` — run `tsc --noEmit`
    - `pnpm --filter @kisan/web lint` — run ESLint checks
    - `pnpm --filter @kisan/web format:check` — verify Prettier formatting
- **`apps/api` (`@kisan/api`)**: NestJS modular monolith backend owning catalog, inventory batches, cart, checkout, payments, orders, and customer accounts. Uses Prisma (PostgreSQL) and Redis.
- **`apps/worker` (`@kisan/worker`)**: Background worker for asynchronous workloads such as order confirmation emails/SMS, invoice generation, stock-threshold alerts, and scheduled cleanups.

### `packages/`

- **`packages/contracts` (`@kisan/contracts`)**: Canonical shared request/response types, enums, and company-owned domain constants shared across `web`, `api`, and `worker`.
- **`packages/config` (`@kisan/config`)**: Centralized TypeScript (`tsconfig/*.json`), ESLint (`eslint/base.mjs`), and Prettier (`prettier/index.mjs`) configurations to keep all workspaces uniform.
- **`packages/ui` (`@kisan/ui`)**: Brand theme tokens and shared React UI primitives used across web surfaces.
- **`packages/shared` (`@kisan/shared`)**: Preserved domain constants and integer-paise INR formatting helpers from initial setup.

### `infra/`, `docs/`, and `scripts/`

- **`infra/docker`**: Houses Docker-related configuration, container build files, and local service documentation alongside root `docker-compose.yml`.
- **`docs`**: Architecture documentation, data model specs, API guides, and operational runbooks.
- **`scripts`**: Developer utilities and CI/local validation scripts (e.g., `scripts/check-env.mjs`).

## Workspace Conventions

- **Package Naming**: All internal packages use the `@kisan/*` scope and resolve via `workspace:*`.
- **Filtering**: Target a single package with `pnpm --filter @kisan/<name> <script>`.
- **Version Control**: `.env` files, `node_modules`, build artifacts (`dist/`, `.next/`), test caches, and private keys/certificates are excluded via `.gitignore`.
