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
  FULFILMENT_ERROR_CODES,
  type FulfilmentErrorCode,
  type FulfilmentErrorDetail,
  FulfilmentException,
} from './fulfilment-errors';

export interface FulfilmentErrorEnvelope {
  statusCode: number;
  code: FulfilmentErrorCode | string;
  message: string;
  details: FulfilmentErrorDetail[];
  requestId: string;
  timestamp: string;
}

@Catch()
export class FulfilmentExceptionFilter implements ExceptionFilter {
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
        context: 'FulfilmentExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.fulfilmentId ? { fulfilmentId: params.fulfilmentId } : {}),
        ...(params?.orderId ? { orderId: params.orderId } : {}),
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'FulfilmentExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.fulfilmentId ? { fulfilmentId: params.fulfilmentId } : {}),
        ...(params?.orderId ? { orderId: params.orderId } : {}),
      });
    }

    const body: FulfilmentErrorEnvelope = {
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
    code: FulfilmentErrorCode | string;
    message: string;
    details: FulfilmentErrorDetail[];
  } {
    if (exception instanceof FulfilmentException) {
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
          code: FULFILMENT_ERROR_CODES.AUTHENTICATION_REQUIRED,
          message: 'Authentication is required to access fulfilment resources',
          details: [],
        };
      }

      if (statusCode === HttpStatus.FORBIDDEN) {
        return {
          statusCode: 403,
          code: FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
          message: 'You do not have permission to perform this fulfilment operation',
          details: [],
        };
      }

      if (statusCode === HttpStatus.BAD_REQUEST) {
        return {
          statusCode: 400,
          code: FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
          message: 'Fulfilment request validation failed',
          details: this.extractValidationDetails(rawResponse),
        };
      }

      if (statusCode === HttpStatus.NOT_FOUND) {
        return {
          statusCode: 404,
          code: FULFILMENT_ERROR_CODES.FULFILMENT_ATTACHMENT_OR_RESOURCE_NOT_FOUND,
          message: 'The requested fulfilment resource could not be found',
          details: [],
        };
      }

      if (statusCode === HttpStatus.SERVICE_UNAVAILABLE) {
        return {
          statusCode: 503,
          code: FULFILMENT_ERROR_CODES.FULFILMENT_SERVICE_UNAVAILABLE,
          message: 'Fulfilment service is temporarily unavailable',
          details: [],
        };
      }

      return {
        statusCode,
        code: FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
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
      code: FULFILMENT_ERROR_CODES.FULFILMENT_OPERATION_FAILED,
      message: 'An unexpected internal error occurred',
      details: [],
    };
  }

  private extractValidationDetails(rawResponse: unknown): FulfilmentErrorDetail[] {
    if (typeof rawResponse !== 'object' || rawResponse === null) {
      return [];
    }

    const body = rawResponse as {
      validationDetails?: StructuredValidationItem[];
    };

    if (Array.isArray(body.validationDetails)) {
      return body.validationDetails.map((item) => ({
        field: item.field,
        code: 'INVALID_VALUE',
        message: item.messages[0] ?? `Invalid value for ${item.field}`,
      }));
    }

    return [];
  }
}
