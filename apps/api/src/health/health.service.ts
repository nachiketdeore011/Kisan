import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../config/app.config';
import { DatabaseHealthRepository } from '../database/database-health.repository';
import type { HealthResponseDto, ReadinessResponseDto } from './dto/health-response.dto';

@Injectable()
export class HealthService {
  constructor(
    private readonly configService: ConfigService,
    private readonly databaseHealthRepository: DatabaseHealthRepository,
  ) {}

  getStatus(): HealthResponseDto {
    const appConfig = this.configService.get<AppConfig>('app');

    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      version: appConfig?.version ?? '0.1.0',
      environment: appConfig?.environment ?? 'development',
    };
  }

  async getReadiness(): Promise<ReadinessResponseDto> {
    const appConfig = this.configService.get<AppConfig>('app');
    const isDatabaseUp = await this.databaseHealthRepository.isDatabaseReady();

    return {
      status: isDatabaseUp ? 'ok' : 'unavailable',
      timestamp: new Date().toISOString(),
      version: appConfig?.version ?? '0.1.0',
      environment: appConfig?.environment ?? 'development',
      checks: {
        database: {
          status: isDatabaseUp ? 'up' : 'down',
        },
      },
    };
  }
}
