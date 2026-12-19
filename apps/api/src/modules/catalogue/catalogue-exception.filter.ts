import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppException } from '../../common/exceptions/app.exception';
import type { RequestWithCorrelationId } from '../../common/middleware/correlation-id.middleware';
import { CATALOGUE_ERROR_CODES } from './catalogue-errors';

@Catch()
export class CatalogueExceptionFilter implements ExceptionFilter {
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
      });
      return;
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const raw = exception.getResponse();
      let message = exception.message;
      const details: Array<{ field: string; code: string; message: string }> = [];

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
              message: typeof item === 'string' ? item : 'Invalid field value',
            });
          }
        }
      }

      response.status(statusCode).json({
        statusCode,
        code:
          statusCode === HttpStatus.FORBIDDEN
            ? CATALOGUE_ERROR_CODES.CATALOGUE_PERMISSION_DENIED
            : statusCode === HttpStatus.UNAUTHORIZED
              ? 'AUTHENTICATION_REQUIRED'
              : 'CATALOGUE_ERROR',
        message,
        details,
        requestId,
        timestamp,
      });
      return;
    }

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'CATALOGUE_INTERNAL_ERROR',
      message: 'An unexpected catalogue error occurred',
      details: [],
      requestId,
      timestamp,
    });
  }
}
