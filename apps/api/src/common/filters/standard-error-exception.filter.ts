import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppException } from '../exceptions/app.exception';
import type { RequestWithCorrelationId } from '../middleware/correlation-id.middleware';

export interface StandardErrorDetail {
  field: string;
  code: string;
  message: string;
}

export interface StandardErrorResponse {
  statusCode: number;
  code: string;
  message: string;
  details: StandardErrorDetail[];
  requestId: string;
  timestamp: string;
}

const DEFAULT_STATUS_CODE: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_ERROR',
  [HttpStatus.UNAUTHORIZED]: 'AUTHENTICATION_REQUIRED',
  [HttpStatus.FORBIDDEN]: 'FEATURE_PERMISSION_DENIED',
  [HttpStatus.NOT_FOUND]: 'RESOURCE_NOT_FOUND',
  [HttpStatus.CONFLICT]: 'RESOURCE_CONFLICT',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

@Catch()
export class StandardErrorExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelationId>();
    const requestId = request.correlationId ?? 'unknown';
    const timestamp = new Date().toISOString();

    if (exception instanceof AppException) {
      response.status(exception.getStatus()).json({
        statusCode: exception.getStatus(),
        code: exception.errorCode,
        message: exception.message,
        details: [],
        requestId,
        timestamp,
      } satisfies StandardErrorResponse);
      return;
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const raw = exception.getResponse();
      let message = exception.message;
      const details: StandardErrorDetail[] = [];

      if (typeof raw === 'object' && raw !== null) {
        const record = raw as Record<string, unknown>;
        if (typeof record.message === 'string') {
          message = record.message;
        } else if (Array.isArray(record.message)) {
          message = 'Validation failed';
          for (const item of record.message) {
            details.push({
              field: 'body',
              code: 'INVALID_VALUE',
              message: typeof item === 'string' ? item : 'Invalid value',
            });
          }
        }
      }

      response.status(statusCode).json({
        statusCode,
        code: DEFAULT_STATUS_CODE[statusCode] ?? 'REQUEST_ERROR',
        message,
        details,
        requestId,
        timestamp,
      } satisfies StandardErrorResponse);
      return;
    }

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
      details: [],
      requestId,
      timestamp,
    } satisfies StandardErrorResponse);
  }
}
