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
  SUPPORT_ERROR_CODES,
  type SupportErrorCode,
  type SupportErrorDetail,
  SupportException,
} from './support-errors';

export interface SupportErrorEnvelope {
  statusCode: number;
  code: SupportErrorCode | string;
  message: string;
  details: SupportErrorDetail[];
  requestId: string;
  timestamp: string;
}

@Catch()
export class SupportExceptionFilter implements ExceptionFilter {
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
        context: 'SupportExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.ticketId ? { ticketId: params.ticketId } : {}),
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'SupportExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.ticketId ? { ticketId: params.ticketId } : {}),
      });
    }

    const body: SupportErrorEnvelope = {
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
    code: SupportErrorCode | string;
    message: string;
    details: SupportErrorDetail[];
  } {
    if (exception instanceof SupportException) {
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
        exception.errorCode === 'STORAGE_UNAVAILABLE'
          ? SUPPORT_ERROR_CODES.SUPPORT_STORAGE_UNAVAILABLE
          : exception.errorCode;
      return {
        statusCode: status,
        code: mappedCode,
        message: exception.message,
        details: [],
      };
    }

    if (
      typeof exception === 'object' &&
      exception !== null &&
      'code' in exception &&
      (exception as { code?: unknown }).code === 'LIMIT_FILE_SIZE'
    ) {
      return {
        statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
        code: SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_TOO_LARGE,
        message: 'Attachment file exceeds the maximum allowed size',
        details: [],
      };
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (statusCode === HttpStatus.UNAUTHORIZED) {
        return {
          statusCode: 401,
          code: SUPPORT_ERROR_CODES.AUTHENTICATION_REQUIRED,
          message: 'Authentication is required to access support resources',
          details: [],
        };
      }

      if (statusCode === HttpStatus.FORBIDDEN) {
        return {
          statusCode: 403,
          code: SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
          message: 'You do not have permission to perform this support operation',
          details: [],
        };
      }

      if (statusCode === HttpStatus.PAYLOAD_TOO_LARGE) {
        return {
          statusCode: 413,
          code: SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_TOO_LARGE,
          message: 'Attachment file exceeds the maximum allowed size',
          details: [],
        };
      }

      if (statusCode === HttpStatus.UNSUPPORTED_MEDIA_TYPE) {
        return {
          statusCode: 415,
          code: SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_TYPE_UNSUPPORTED,
          message: 'Attachment file type is not supported',
          details: [],
        };
      }

      if (statusCode === HttpStatus.TOO_MANY_REQUESTS) {
        return {
          statusCode: 429,
          code: SUPPORT_ERROR_CODES.SUPPORT_RATE_LIMIT_EXCEEDED,
          message: 'Support request rate limit exceeded',
          details: [],
        };
      }

      if (statusCode === HttpStatus.BAD_REQUEST) {
        const details = this.extractValidationDetails(rawResponse);
        const contentError = details.find(
          (d) => d.field === 'content' || d.field === 'description',
        );
        if (contentError && details.length === 1) {
          return {
            statusCode: 400,
            code: SUPPORT_ERROR_CODES.SUPPORT_MESSAGE_REQUIRED,
            message: 'A non-empty message is required',
            details,
          };
        }
        return {
          statusCode: 400,
          code: SUPPORT_ERROR_CODES.SUPPORT_REQUEST_INVALID,
          message: 'Support request validation failed',
          details,
        };
      }

      if (statusCode === HttpStatus.NOT_FOUND) {
        return {
          statusCode: 404,
          code: SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
          message: 'The requested support resource could not be found',
          details: [],
        };
      }

      return {
        statusCode,
        code: SUPPORT_ERROR_CODES.SUPPORT_REQUEST_INVALID,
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
      code: SUPPORT_ERROR_CODES.SUPPORT_OPERATION_FAILED,
      message: 'An unexpected internal error occurred',
      details: [],
    };
  }

  private extractValidationDetails(rawResponse: unknown): SupportErrorDetail[] {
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
