import { HttpStatus, Injectable } from '@nestjs/common';
import { SUPPORT_ERROR_CODES, SupportException } from './support-errors';

@Injectable()
export class SupportRateLimitService {
  private readonly buckets = new Map<string, number[]>();

  consumeOrThrow(
    key: string,
    limit = Number(process.env.SUPPORT_RATE_LIMIT_MAX ?? 60),
    windowMs = Number(process.env.SUPPORT_RATE_LIMIT_WINDOW_MS ?? 60_000),
  ): void {
    const now = Date.now();
    const recent = (this.buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= limit) {
      throw new SupportException(
        HttpStatus.TOO_MANY_REQUESTS,
        SUPPORT_ERROR_CODES.SUPPORT_RATE_LIMIT_EXCEEDED,
        'Support request rate limit exceeded. Please try again later',
      );
    }
    recent.push(now);
    this.buckets.set(key, recent);
  }
}
