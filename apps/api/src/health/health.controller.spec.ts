import { HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { DatabaseHealthRepository } from '../database/database-health.repository';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

describe('HealthController', () => {
  const mockConfigService = {
    get: jest.fn().mockReturnValue({
      version: '0.1.0',
      environment: 'test',
    }),
  } as unknown as ConfigService;

  it('returns safe liveness status, timestamp, version, and environment', () => {
    const mockDbHealthRepo = {
      isDatabaseReady: jest.fn(),
    } as unknown as DatabaseHealthRepository;

    const service = new HealthService(mockConfigService, mockDbHealthRepo);
    const controller = new HealthController(service);
    const result = controller.getHealth();

    expect(result.status).toBe('ok');
    expect(result.version).toBe('0.1.0');
    expect(result.environment).toBe('test');
    expect(Number.isNaN(Date.parse(result.timestamp))).toBe(false);
  });

  it('returns ok readiness when PostgreSQL check succeeds', async () => {
    const mockDbHealthRepo = {
      isDatabaseReady: jest.fn().mockResolvedValue(true),
    } as unknown as DatabaseHealthRepository;

    const mockRes = {
      status: jest.fn(),
    } as unknown as Response;

    const service = new HealthService(mockConfigService, mockDbHealthRepo);
    const controller = new HealthController(service);
    const result = await controller.getReadiness(mockRes);

    expect(mockRes.status).not.toHaveBeenCalled();
    expect(result.status).toBe('ok');
    expect(result.checks).toEqual({ database: { status: 'up' } });
  });

  it('sets 503 status and returns unavailable when PostgreSQL check fails', async () => {
    const mockDbHealthRepo = {
      isDatabaseReady: jest.fn().mockResolvedValue(false),
    } as unknown as DatabaseHealthRepository;

    const mockRes = {
      status: jest.fn(),
    } as unknown as Response;

    const service = new HealthService(mockConfigService, mockDbHealthRepo);
    const controller = new HealthController(service);
    const result = await controller.getReadiness(mockRes);

    expect(mockRes.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(result.status).toBe('unavailable');
    expect(result.checks).toEqual({ database: { status: 'down' } });
  });
});
