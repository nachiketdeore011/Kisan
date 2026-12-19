import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// `prisma generate` and `prisma validate` do not connect to PostgreSQL,
// so keep a harmless fallback only when DATABASE_URL is absent on a fresh checkout.
// Migrations and runtime commands require a real DATABASE_URL configured in .env.
const datasourceUrl =
  process.env.DATABASE_URL?.trim() || 'postgresql://localhost:5432/kisan_dev?schema=public';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: datasourceUrl,
  },
});
