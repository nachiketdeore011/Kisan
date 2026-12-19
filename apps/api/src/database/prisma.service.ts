import { Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import type { AppConfig } from '../config/app.config';
import { PrismaClient } from '../generated/prisma/client';
import { StructuredLoggerService } from '../shared/logger/structured-logger.service';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool | null;
  private readonly isConfigured: boolean;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: StructuredLoggerService,
  ) {
    const appCfg = configService.get<AppConfig>('app');
    const connectionString = appCfg?.databaseUrl;
    const isConfigured = Boolean(connectionString);

    const pool = isConfigured
      ? new Pool({
          connectionString,
          max: 10,
          connectionTimeoutMillis: 3000,
          idleTimeoutMillis: 30000,
        })
      : null;

    const adapter = new PrismaPg(
      pool ?? {
        connectionString: 'postgresql://unconfigured:unconfigured@127.0.0.1:5432/unconfigured',
      },
    );

    super({ adapter });
    this.pool = pool;
    this.isConfigured = isConfigured;
  }

  async onModuleInit(): Promise<void> {
    if (!this.isConfigured) {
      this.logger.warn(
        'DATABASE_URL is not configured; database readiness will report unavailable.',
        'PrismaService',
      );
      return;
    }

    try {
      await this.$connect();
      await this.$queryRaw`SELECT 1`;
      this.logger.log('PostgreSQL connection established via Prisma.', 'PrismaService');
    } catch {
      this.logger.error(
        'Failed to connect to PostgreSQL during application startup.',
        undefined,
        'PrismaService',
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.isConfigured) {
      return;
    }

    try {
      await this.$disconnect();
      if (this.pool) {
        await this.pool.end();
      }
      this.logger.log('PostgreSQL connection disconnected gracefully.', 'PrismaService');
    } catch {
      this.logger.error(
        'Error occurred while disconnecting PostgreSQL client.',
        undefined,
        'PrismaService',
      );
    }
  }

  hasConfiguration(): boolean {
    return this.isConfigured;
  }
}
