# Troubleshooting

- **PostgreSQL unavailable:** run `docker compose ps postgres` and inspect `docker compose logs postgres`.
- **Redis unavailable:** run `docker compose ps redis` and `docker compose logs redis`.
- **MinIO unavailable:** run `docker compose ps minio` and verify `/minio/health/live`.
- **Prisma migration mismatch:** run `pnpm db:migrate:status`; do not edit or delete migration history.
- **Payment provider unavailable:** confirm the active provider and credentials. Production must never fall back to Mock.
- **Webhook rejected:** verify the raw-body route, timestamp/replay window and provider signature secret.
- **Failed worker jobs:** inspect BullMQ failed sets and retry only through an idempotent recovery procedure.
