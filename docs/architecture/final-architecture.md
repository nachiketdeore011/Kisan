# Final Architecture

The system remains a single-company e-commerce monorepo:

- `apps/web`: Next.js storefront and administrative console.
- `apps/api`: NestJS API, Prisma data access, authentication, commerce, payments, documents and support.
- `apps/worker`: BullMQ worker for webhooks, notifications, invoices and refunds.
- PostgreSQL: authoritative application and financial records.
- Redis: queues and short-lived operational state.
- MinIO: private invoice, credit-note and support documents.

Critical financial state transitions use Prisma transactions and lifecycle services. External provider communication is isolated behind gateway and webhook adapters. No customer card or CVV data is stored.
