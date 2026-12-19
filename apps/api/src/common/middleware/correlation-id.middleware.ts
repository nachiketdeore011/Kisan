import { Injectable, type NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'x-request-id';
const SAFE_CORRELATION_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export interface RequestWithCorrelationId extends Request {
  correlationId?: string;
}

@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: RequestWithCorrelationId, res: Response, next: NextFunction): void {
    const incomingHeader = req.header(REQUEST_ID_HEADER) ?? req.header('x-correlation-id');
    const candidate = incomingHeader?.trim();
    const correlationId =
      candidate && SAFE_CORRELATION_ID_PATTERN.test(candidate) ? candidate : randomUUID();

    req.correlationId = correlationId;
    res.setHeader(REQUEST_ID_HEADER, correlationId);
    next();
  }
}
