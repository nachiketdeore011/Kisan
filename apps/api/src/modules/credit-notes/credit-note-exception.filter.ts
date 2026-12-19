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
  CREDIT_NOTE_ERROR_CODES,
  type CreditNoteErrorCode,
  type CreditNoteErrorDetail,
  CreditNoteException,
} from './credit-note-errors';

export interface CreditNoteErrorEnvelope {
  statusCode: number;
  code: CreditNoteErrorCode | string;
  message: string;
  details: CreditNoteErrorDetail[];
  requestId: string;
  timestamp: string;
}

@Catch()
export class CreditNoteExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: StructuredLoggerService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelationId>();
    const requestId = request.correlationId ?? 'unknown';
    const timestamp = new Date().toISOString();
    const method = request.method;
    const rawPath = (request.originalUrl ?? request.url).split('?')[0] ?? '';

    const normalized = this.normalizeException(exception, rawPath);
    const params = request.params as Record<string, string | undefined> | undefined;

    if (normalized.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.logStructured('error', {
        context: 'CreditNoteExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.creditNoteId ? { creditNoteId: params.creditNoteId } : {}),
        ...(params?.refundId ? { refundId: params.refundId } : {}),
        ...(params?.orderId ? { orderId: params.orderId } : {}),
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'CreditNoteExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.creditNoteId ? { creditNoteId: params.creditNoteId } : {}),
        ...(params?.refundId ? { refundId: params.refundId } : {}),
        ...(params?.orderId ? { orderId: params.orderId } : {}),
      });
    }

    const body: CreditNoteErrorEnvelope = {
      statusCode: normalized.statusCode,
      code: normalized.code,
      message: normalized.message,
      details: normalized.details,
      requestId,
      timestamp,
    };

    response.status(normalized.statusCode).json(body);
  }

  private normalizeException(
    exception: unknown,
    path: string,
  ): {
    statusCode: number;
    code: CreditNoteErrorCode | string;
    message: string;
    details: CreditNoteErrorDetail[];
  } {
    if (exception instanceof CreditNoteException) {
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
          code: CREDIT_NOTE_ERROR_CODES.AUTHENTICATION_REQUIRED,
          message: 'Authentication is required to access credit note resources',
          details: [],
        };
      }

      if (statusCode === HttpStatus.FORBIDDEN) {
        return {
          statusCode: 403,
          code: CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
          message: 'You do not have permission to perform this credit note operation',
          details: [],
        };
      }

      if (statusCode === HttpStatus.NOT_FOUND) {
        return {
          statusCode: 404,
          code: CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
          message: 'The requested credit note could not be found',
          details: [],
        };
      }

      if (statusCode === HttpStatus.SERVICE_UNAVAILABLE) {
        return {
          statusCode: 503,
          code: CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_DOCUMENT_UNAVAILABLE,
          message: 'Credit note document service is temporarily unavailable',
          details: [],
        };
      }

      if (statusCode === HttpStatus.BAD_REQUEST) {
        const details = this.extractMappedDetails(rawResponse);
        const fallbackField = path.includes('/refunds/')
          ? 'refundId'
          : path.includes('/credit-notes/')
            ? 'creditNoteId'
            : path.includes('/orders/')
              ? 'orderId'
              : 'request';
        return {
          statusCode: 400,
          code: CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REQUEST_INVALID,
          message: 'Credit note request parameters are invalid',
          details:
            details.length > 0
              ? details
              : [
                  {
                    field: fallbackField,
                    code: 'INVALID_REQUEST',
                    message: 'Invalid identifier or request payload',
                  },
                ],
        };
      }
    }

    return {
      statusCode: 500,
      code: CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_GENERATION_FAILED,
      message: 'An unexpected internal error occurred while processing the credit note request',
      details: [],
    };
  }

  private extractMappedDetails(rawResponse: string | object): CreditNoteErrorDetail[] {
    if (typeof rawResponse !== 'object' || rawResponse === null) {
      return [];
    }

    const items = (rawResponse as { validationDetails?: StructuredValidationItem[] })
      .validationDetails;
    if (!Array.isArray(items)) {
      return [];
    }

    return items.map((item) => {
      const constraintKeys = Object.keys(item.constraints);
      let code = 'INVALID_VALUE';
      if (constraintKeys.includes('isDefined') || constraintKeys.includes('isNotEmpty')) {
        code = 'REQUIRED';
      } else if (constraintKeys.includes('isUuid')) {
        code = 'INVALID_UUID';
      } else if (constraintKeys.includes('whitelistValidation')) {
        code = 'UNEXPECTED_FIELD';
      }

      return {
        field: item.field,
        code,
        message: item.messages[0] ?? 'Invalid value',
      };
    });
  }
}
