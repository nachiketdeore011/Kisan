import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { HealthResponseDto, ReadinessResponseDto } from './dto/health-response.dto';
import { HealthService } from './health.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Check API service liveness' })
  @ApiOkResponse({
    description: 'Service is healthy and accepting requests',
    type: HealthResponseDto,
  })
  getHealth(): HealthResponseDto {
    return this.healthService.getStatus();
  }

  @Get('readiness')
  @ApiOperation({ summary: 'Check API and PostgreSQL database readiness' })
  @ApiOkResponse({
    description: 'Service and PostgreSQL database are ready',
    type: ReadinessResponseDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'PostgreSQL database is unavailable',
    type: ReadinessResponseDto,
  })
  async getReadiness(@Res({ passthrough: true }) res: Response): Promise<ReadinessResponseDto> {
    const readiness = await this.healthService.getReadiness();

    if (readiness.status !== 'ok') {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
    }

    return readiness;
  }
}
