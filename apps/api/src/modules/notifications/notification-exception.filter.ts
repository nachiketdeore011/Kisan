import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import type { StructuredValidationItem } from '../../app.setup';
import { AppException } from '../../common/exceptions/app.exception';
import type { RequestWithCorrelationId } from '../../common/middleware/correlation-id.middleware';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import {
  NOTIFICATION_ERROR_CODES,
  type NotificationErrorCode,
  type NotificationErrorDetail,
  NotificationException,
} from './notification-errors';

export interface NotificationErrorEnvelope {
  statusCode: number;
  code: NotificationErrorCode | string;
  message: string;
  details: NotificationErrorDetail[];
  requestId: string;
  timestamp: string;
}

@Catch()
export class NotificationExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: StructuredLoggerService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelationId>();
    const requestId = request.correlationId ?? 'unknown';
    const timestamp = new Date().toISOString();
    const method = request.method;
    const rawPath = (request.originalUrl ?? request.url).split('?')[0] ?? '';

    const normalized = this.normalizeException(exception);
    const params = request.params as Record<string, string | undefined> | undefined;

    if (normalized.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.logStructured('error', {
        context: 'NotificationExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.notificationId ? { notificationId: params.notificationId } : {}),
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'NotificationExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.notificationId ? { notificationId: params.notificationId } : {}),
      });
    }

    const body: NotificationErrorEnvelope = {
      statusCode: normalized.statusCode,
      code: normalized.code,
      message: normalized.message,
      details: normalized.details,
      requestId,
      timestamp,
    };

    response.status(normalized.statusCode).json(body);
  }

  private normalizeException(exception: unknown): {
    statusCode: number;
    code: NotificationErrorCode | string;
    message: string;
    details: NotificationErrorDetail[];
  } {
    if (exception instanceof NotificationException) {
      return {
        statusCode: exception.getStatus(),
        code: exception.errorCode,
        message: exception.message,
        details: exception.details,
      };
    }

    if (exception instanceof AppException) {
      return {
        statusCode: exception.getStatus(),
        code: exception.errorCode,
        message: exception.message,
        details: [],
      };
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (statusCode === HttpStatus.UNAUTHORIZED) {
        return {
          statusCode: 401,
          code: NOTIFICATION_ERROR_CODES.AUTHENTICATION_REQUIRED,
          message: 'Authentication is required to access notification resources',
          details: [],
        };
      }

      if (statusCode === HttpStatus.FORBIDDEN) {
        return {
          statusCode: 403,
          code: NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
          message: 'You do not have permission to perform this notification operation',
          details: [],
        };
      }

      if (statusCode === HttpStatus.BAD_REQUEST) {
        const details = this.extractValidationDetails(rawResponse);
        return {
          statusCode: 400,
          code: NOTIFICATION_ERROR_CODES.NOTIFICATION_REQUEST_INVALID,
          message: 'Notification request validation failed',
          details,
        };
      }

      if (statusCode === HttpStatus.NOT_FOUND) {
        return {
          statusCode: 404,
          code: NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
          message: 'The requested notification resource could not be found',
          details: [],
        };
      }

      return {
        statusCode,
        code: NOTIFICATION_ERROR_CODES.NOTIFICATION_REQUEST_INVALID,
        message:
          typeof rawResponse === 'object' &&
          rawResponse !== null &&
          'message' in rawResponse &&
          typeof (rawResponse as { message?: unknown }).message === 'string'
            ? (rawResponse as { message: string }).message
            : exception.message,
        details: [],
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred',
      details: [],
    };
  }

  private extractValidationDetails(rawResponse: unknown): NotificationErrorDetail[] {
    if (typeof rawResponse !== 'object' || rawResponse === null) {
      return [];
    }

    const body = rawResponse as {
      validationErrors?: StructuredValidationItem[];
      message?: unknown;
    };

    if (Array.isArray(body.validationErrors)) {
      return body.validationErrors.map((item) => ({
        field: item.field,
        code: 'INVALID_VALUE',
        message: item.constraints[0] ?? `Invalid value for ${item.field}`,
      }));
    }

    return [];
  }
}
