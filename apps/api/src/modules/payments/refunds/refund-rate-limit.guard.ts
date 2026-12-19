import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { REFUND_ERROR_CODES, RefundException } from './refund-errors';

interface RateWindowBucket {
  count: number;
  resetAt: number;
}

@Injectable()
export class RefundRateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, RateWindowBucket>();
  private readonly windowMs = 60_000;
  private readonly maxRequestsPerWindow = 120;

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const ip = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    const key = `${ip}:${req.method}:${req.route ? String((req.route as { path?: unknown }).path ?? '') : req.path}`;
    const now = Date.now();

    const current = this.buckets.get(key);
    if (!current || now >= current.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return true;
    }

    current.count += 1;
    if (current.count > this.maxRequestsPerWindow) {
      throw new RefundException(
        HttpStatus.TOO_MANY_REQUESTS,
        REFUND_ERROR_CODES.RATE_LIMIT_EXCEEDED,
        'Rate limit exceeded for refund operations',
      );
    }

    return true;
  }
}
