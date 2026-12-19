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
  BUSINESS_ERROR_CODES,
  type BusinessErrorCode,
  type BusinessErrorDetail,
  BusinessException,
} from './business-errors';

export interface BusinessErrorEnvelope {
  statusCode: number;
  code: BusinessErrorCode | string;
  message: string;
  details: BusinessErrorDetail[];
  requestId: string;
  timestamp: string;
}

@Catch()
export class BusinessExceptionFilter implements ExceptionFilter {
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
        context: 'BusinessExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.businessId ? { businessId: params.businessId } : {}),
        ...(params?.orderId ? { orderId: params.orderId } : {}),
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'BusinessExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.businessId ? { businessId: params.businessId } : {}),
        ...(params?.orderId ? { orderId: params.orderId } : {}),
      });
    }

    const body: BusinessErrorEnvelope = {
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
    code: BusinessErrorCode | string;
    message: string;
    details: BusinessErrorDetail[];
  } {
    if (exception instanceof BusinessException) {
      return {
        statusCode: exception.getStatus(),
        code: exception.errorCode,
        message: exception.message,
        details: exception.details,
      };
    }

    if (exception instanceof AppException) {
      const status = exception.getStatus();
      const mappedCode =
        exception.errorCode === BUSINESS_ERROR_CODES.AUTHENTICATION_REQUIRED ||
        exception.errorCode === BUSINESS_ERROR_CODES.AUTHENTICATION_INVALID ||
        exception.errorCode === BUSINESS_ERROR_CODES.AUTHENTICATION_EXPIRED
          ? exception.errorCode
          : exception.errorCode;

      return {
        statusCode: status,
        code: mappedCode,
        message: exception.message,
        details: [],
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (typeof rawResponse === 'object' && rawResponse !== null) {
        const resObj = rawResponse as {
          message?: unknown;
          validationErrors?: StructuredValidationItem[];
          code?: string;
        };

        if (Array.isArray(resObj.validationErrors)) {
          return {
            statusCode: HttpStatus.BAD_REQUEST,
            code: BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
            message: 'Business request validation failed',
            details: resObj.validationErrors.map((item) => ({
              field: item.field,
              code: 'INVALID_VALUE',
              message: item.constraints[0] ?? 'Invalid value',
            })),
          };
        }

        if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
          return {
            statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
            code: BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
            message: 'Uploaded business document exceeds maximum permitted file size',
            details: [],
          };
        }

        if (status === HttpStatus.NOT_FOUND) {
          return {
            statusCode: HttpStatus.NOT_FOUND,
            code: BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
            message:
              typeof resObj.message === 'string'
                ? resObj.message
                : 'The requested business resource could not be found',
            details: [],
          };
        }

        if (status === HttpStatus.FORBIDDEN) {
          return {
            statusCode: HttpStatus.FORBIDDEN,
            code: BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
            message:
              typeof resObj.message === 'string'
                ? resObj.message
                : 'You do not have permission to perform this business operation',
            details: [],
          };
        }

        const msg =
          typeof resObj.message === 'string'
            ? resObj.message
            : Array.isArray(resObj.message)
              ? String(resObj.message[0] ?? 'Invalid business request')
              : exception.message;

        return {
          statusCode: status,
          code:
            status === HttpStatus.BAD_REQUEST
              ? BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID
              : (resObj.code ?? BUSINESS_ERROR_CODES.BUSINESS_OPERATION_FAILED),
          message: msg,
          details: [],
        };
      }

      return {
        statusCode: status,
        code:
          status === HttpStatus.BAD_REQUEST
            ? BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID
            : status === HttpStatus.FORBIDDEN
              ? BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED
              : BUSINESS_ERROR_CODES.BUSINESS_OPERATION_FAILED,
        message: exception.message,
        details: [],
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: BUSINESS_ERROR_CODES.BUSINESS_OPERATION_FAILED,
      message: 'An unexpected error occurred while processing the business request',
      details: [],
    };
  }
}
