import { HttpStatus, Injectable } from '@nestjs/common';
import { PROMOTION_ERROR_CODES, PromotionException } from './promotion-errors';

@Injectable()
export class PromotionRateLimitService {
  private readonly buckets = new Map<string, number[]>();

  consumeOrThrow(key: string, maxRequests: number, windowMs: number): void {
    const now = Date.now();
    const cutoff = now - windowMs;
    const history = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (history.length >= maxRequests) {
      this.buckets.set(key, history);
      throw new PromotionException(
        HttpStatus.TOO_MANY_REQUESTS,
        PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
        'Too many coupon validation requests; please retry shortly',
      );
    }

    history.push(now);
    this.buckets.set(key, history);
  }
}
