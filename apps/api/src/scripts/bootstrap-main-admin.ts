import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import {
  bootstrapMainAdmin,
  validateBootstrapEnv,
} from './bootstrap-main-admin.logic';

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL must be configured before running MAIN_ADMIN bootstrap.');
  }

  const input = validateBootstrapEnv(process.env);
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter });

  try {
    const result = await bootstrapMainAdmin(
      prisma as unknown as Parameters<typeof bootstrapMainAdmin>[0],
      input,
    );
    console.log(
      `[bootstrap-main-admin] ${result.action}: email=${result.email}, employeeRef=${result.employeeRef}, permissionsSynced=${result.permissionCount}`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(
    `[bootstrap-main-admin] ERROR: ${err instanceof Error ? err.message : 'Bootstrap failed'}`,
  );
  process.exit(1);
});
