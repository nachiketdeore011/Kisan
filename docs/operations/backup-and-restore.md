# PostgreSQL Backup and Restore

Use a dedicated test database for restore rehearsal.

Backup:

```powershell
docker exec kisan-postgres pg_dump -U kisan -d kisan_dev -Fc -f /tmp/kisan.dump
docker cp kisan-postgres:/tmp/kisan.dump ./kisan-backup.dump
```

Restore into an isolated database:

```sql
CREATE DATABASE kisan_restore;
```

```powershell
docker cp ./kisan-backup.dump kisan-postgres:/tmp/kisan-backup.dump
docker exec kisan-postgres pg_restore -U kisan -d kisan_restore --clean --if-exists /tmp/kisan-backup.dump
```

Never restore test or development data over the only production or business-data copy.
