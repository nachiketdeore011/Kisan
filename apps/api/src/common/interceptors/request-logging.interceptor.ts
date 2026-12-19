import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import type { Response } from 'express';
import { Observable, tap } from 'rxjs';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import type { RequestWithCorrelationId } from '../middleware/correlation-id.middleware';

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
  constructor(private readonly logger: StructuredLoggerService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const http = context.switchToHttp();
    const request = http.getRequest<RequestWithCorrelationId>();
    const response = http.getResponse<Response>();

    const startNs = process.hrtime.bigint();
    const method = request.method;
    const path = (request.originalUrl ?? request.url).split('?')[0] ?? '/';
    const requestId = request.correlationId ?? 'unknown';

    return next.handle().pipe(
      tap({
        next: () => {
          const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
          this.logger.logStructured('info', {
            context: 'HttpRequest',
            requestId,
            method,
            path,
            statusCode: response.statusCode,
            durationMs: Number(durationMs.toFixed(2)),
          });
        },
      }),
    );
  }
}
