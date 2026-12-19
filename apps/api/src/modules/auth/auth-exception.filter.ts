import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppException } from '../../common/exceptions/app.exception';
import { AUTH_ERROR_CODES } from '../../common/auth/auth-errors';
import type { RequestWithCorrelationId } from '../../common/middleware/correlation-id.middleware';

export interface StandardErrorDetail {
  field: string;
  code: string;
  message: string;
}

export interface StandardErrorEnvelope {
  statusCode: number;
  code: string;
  message: string;
  details: StandardErrorDetail[];
  requestId: string;
  timestamp: string;
}

const STATUS_DEFAULT_CODE: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'AUTH_VALIDATION_FAILED',
  [HttpStatus.UNAUTHORIZED]: AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
  [HttpStatus.FORBIDDEN]: AUTH_ERROR_CODES.AUTH_PERMISSION_DENIED,
  [HttpStatus.NOT_FOUND]: 'AUTH_RESOURCE_NOT_FOUND',
  [HttpStatus.CONFLICT]: 'AUTH_CONFLICT',
  [HttpStatus.TOO_MANY_REQUESTS]: AUTH_ERROR_CODES.AUTH_RATE_LIMITED,
};

@Catch()
export class AuthExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelationId>();
    const requestId = request.correlationId ?? 'unknown';
    const timestamp = new Date().toISOString();

    if (exception instanceof AppException) {
      const statusCode = exception.getStatus();
      response.status(statusCode).json({
        statusCode,
        code: exception.errorCode,
        message: exception.message,
        details: [],
        requestId,
        timestamp,
      } satisfies StandardErrorEnvelope);
      return;
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const raw = exception.getResponse();
      let message = exception.message;
      let details: StandardErrorDetail[] = [];

      if (typeof raw === 'object' && raw !== null) {
        const record = raw as Record<string, unknown>;
        if (typeof record.message === 'string') {
          message = record.message;
        } else if (Array.isArray(record.message)) {
          message = 'Validation failed';
          details = record.message.map((item) => {
            if (typeof item === 'string') {
              return { field: 'body', code: 'INVALID_VALUE', message: item };
            }
            const fieldObj = item as Record<string, unknown>;
            const constraints = fieldObj.constraints;
            const firstMsg = Array.isArray(constraints)
              ? String(constraints[0] ?? 'Invalid value')
              : 'Invalid value';
            return {
              field: String(fieldObj.property ?? 'body'),
              code: 'INVALID_VALUE',
              message: firstMsg,
            };
          });
        }
      }

      response.status(statusCode).json({
        statusCode,
        code: STATUS_DEFAULT_CODE[statusCode] ?? 'AUTH_ERROR',
        message,
        details,
        requestId,
        timestamp,
      } satisfies StandardErrorEnvelope);
      return;
    }

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'AUTH_INTERNAL_ERROR',
      message: 'An unexpected authentication error occurred',
      details: [],
      requestId,
      timestamp,
    } satisfies StandardErrorEnvelope);
  }
}
