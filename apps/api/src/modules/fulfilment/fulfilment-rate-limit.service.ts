import { HttpStatus, Injectable } from '@nestjs/common';
import { FULFILMENT_ERROR_CODES, FulfilmentException } from './fulfilment-errors';

@Injectable()
export class FulfilmentRateLimitService {
  private readonly buckets = new Map<string, number[]>();

  consumeOrThrow(key: string, maxRequests: number, windowMs: number): void {
    const now = Date.now();
    const cutoff = now - windowMs;
    const history = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (history.length >= maxRequests) {
      this.buckets.set(key, history);
      throw new FulfilmentException(
        HttpStatus.TOO_MANY_REQUESTS,
        FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
        'Too many fulfilment verification requests; please retry shortly',
      );
    }

    history.push(now);
    this.buckets.set(key, history);
  }
}
