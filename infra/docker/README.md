# Docker Infrastructure

This directory holds container and local infrastructure definitions for the KISAN Natural Foods platform.

- Root local services (PostgreSQL 17 and Redis 7) are defined in [`../../docker-compose.yml`](../../docker-compose.yml).
- Future service-specific `Dockerfile` definitions, database initialization scripts, and container overrides belong in subdirectories under `infra/docker/`.

## Local Usage

Ensure Docker Desktop is running, then start PostgreSQL and Redis from the repository root:

```bash
docker compose up -d
```
