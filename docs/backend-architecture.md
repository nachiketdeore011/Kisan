# Backend Architecture (`apps/api`)

## Overview

`apps/api` (`@kisan/api`) is a NestJS + TypeScript modular monolith serving as the backend for the single-company Indian natural foods e-commerce platform. Our company is the sole seller; there is no multi-vendor marketplace functionality.

## Directory Structure

```text
apps/api/
├── src/
│   ├── main.ts                         # Express/Nest bootstrap and HTTP listener
│   ├── app.setup.ts                    # Shared security, CORS, prefix, pipe, and Swagger setup
│   ├── app.module.ts                   # Root module, ConfigModule, middleware, global providers
│   ├── common/
│   │   ├── decorators/                 # @CorrelationId() parameter decorator
│   │   ├── exceptions/                 # AppException with explicit application errorCode
│   │   ├── filters/                    # Global AllExceptionsFilter (safe standardized errors)
│   │   ├── guards/                     # Reserved for authentication & authorization guards
│   │   ├── interceptors/               # RequestLoggingInterceptor (duration + status logs)
│   │   └── middleware/                 # CorrelationIdMiddleware (x-request-id propagation)
│   ├── config/
│   │   ├── env.schema.ts               # Startup Zod validation (enforces production CORS rules)
│   │   ├── app.config.ts               # Typed registerAs('app') settings
│   │   └── swagger.config.ts           # Conditional OpenAPI setup (/api/v1/docs)
│   ├── health/
│   │   ├── dto/health-response.dto.ts  # OpenAPI response schema for health checks
│   │   ├── health.controller.ts        # GET /api/v1/health
│   │   ├── health.module.ts
│   │   └── health.service.ts
│   ├── shared/
│   │   └── logger/                     # Structured JSON logger with secret key redaction
│   ├── database/                       # Reserved for PostgreSQL/Prisma integration
│   └── modules/                        # Reserved for domain modules (catalog, cart, orders, etc.)
├── test/
│   ├── app.e2e-spec.ts                 # Supertest integration tests for foundation endpoints
│   └── jest-e2e.json                   # E2E Jest configuration
├── .env.example                        # Safe environment placeholders
├── eslint.config.mjs                   # ESLint configuration extending @kisan/config
├── jest.config.ts                      # Unit test Jest configuration
├── nest-cli.json                       # Nest CLI build configuration
├── package.json                        # @kisan/api scripts and dependencies
├── tsconfig.build.json                 # Production build TypeScript config
└── tsconfig.json                       # Strict TypeScript config
```

## Environment Configuration & Startup Validation

- Configuration is loaded via `@nestjs/config` (`ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv })`).
- `validateEnv` validates `NODE_ENV`, `API_PORT`, `APP_NAME`, `APP_VERSION`, `CORS_ORIGINS`, `SWAGGER_ENABLED`, `REQUEST_BODY_LIMIT`, and `LOG_LEVEL` at startup before accepting traffic.
- Production mode (`NODE_ENV=production`) fails fast if `CORS_ORIGINS` is empty or includes `*`.

## Security Configuration

- **HTTP Headers:** Configured via `helmet()` plus `app.disable('x-powered-by')`.
- **CORS:** Environment-driven allowlist (`CORS_ORIGINS`) with credentials enabled and explicit `x-request-id` header exposure.
- **Request Size Limits:** `json` and `urlencoded` body parsers enforce `REQUEST_BODY_LIMIT` (default `1mb`).
- **Validation:** Global `ValidationPipe` enables `whitelist: true`, `forbidNonWhitelisted: true`, and `transform: true`.
- **Swagger Exposure:** Mounted at `/api/v1/docs` only when `NODE_ENV !== 'production'` and `SWAGGER_ENABLED=true`.
- **Graceful Shutdown:** `app.enableShutdownHooks()` and `OnModuleDestroy` ensure orderly shutdown on termination signals.

## Local Execution Commands

Run from the repository root (or inside `apps/api`):

- `pnpm dev:api` / `pnpm --filter @kisan/api dev` — start NestJS watch server (default port `4000`)
- `pnpm --filter @kisan/api build` — compile production bundle to `apps/api/dist/`
- `pnpm --filter @kisan/api start:prod` — run compiled production server (`node dist/main.js`)
- `pnpm --filter @kisan/api typecheck` — run `tsc --noEmit`
- `pnpm --filter @kisan/api lint` — run ESLint checks
- `pnpm --filter @kisan/api test` — run unit tests (`jest`)
- `pnpm --filter @kisan/api test:e2e` — run end-to-end foundation tests (`jest --config ./test/jest-e2e.json`)
