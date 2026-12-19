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
  INVOICE_ERROR_CODES,
  type InvoiceErrorCode,
  type InvoiceErrorDetail,
  InvoiceException,
} from './invoice-errors';

export interface InvoiceErrorEnvelope {
  statusCode: number;
  code: InvoiceErrorCode | string;
  message: string;
  details: InvoiceErrorDetail[];
  requestId: string;
  timestamp: string;
}

@Catch()
export class InvoiceExceptionFilter implements ExceptionFilter {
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
        context: 'InvoiceExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.invoiceId ? { invoiceId: params.invoiceId } : {}),
        ...(params?.orderId ? { orderId: params.orderId } : {}),
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'InvoiceExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.invoiceId ? { invoiceId: params.invoiceId } : {}),
        ...(params?.orderId ? { orderId: params.orderId } : {}),
      });
    }

    const body: InvoiceErrorEnvelope = {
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
    code: InvoiceErrorCode | string;
    message: string;
    details: InvoiceErrorDetail[];
  } {
    if (exception instanceof InvoiceException) {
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
          code: INVOICE_ERROR_CODES.AUTHENTICATION_REQUIRED,
          message: 'Authentication is required to access invoice resources',
          details: [],
        };
      }

      if (statusCode === HttpStatus.FORBIDDEN) {
        return {
          statusCode: 403,
          code: INVOICE_ERROR_CODES.INVOICE_PERMISSION_DENIED,
          message: 'You do not have permission to perform this invoice operation',
          details: [],
        };
      }

      if (statusCode === HttpStatus.NOT_FOUND) {
        return {
          statusCode: 404,
          code: INVOICE_ERROR_CODES.INVOICE_NOT_FOUND,
          message: 'The requested invoice resource was not found',
          details: [],
        };
      }

      if (statusCode === HttpStatus.SERVICE_UNAVAILABLE) {
        return {
          statusCode: 503,
          code: INVOICE_ERROR_CODES.INVOICE_DOCUMENT_UNAVAILABLE,
          message: 'Invoice document service is temporarily unavailable',
          details: [],
        };
      }

      if (statusCode === HttpStatus.BAD_REQUEST) {
        const details = this.extractMappedDetails(rawResponse);
        if (details.length === 0 && path.includes('/orders/')) {
          return {
            statusCode: 400,
            code: INVOICE_ERROR_CODES.INVOICE_ORDER_ID_INVALID,
            message: 'Order ID must be a valid UUID',
            details: [
              {
                field: 'orderId',
                code: 'INVALID_UUID',
                message: 'Order ID must be a valid UUID v4',
              },
            ],
          };
        }

        return {
          statusCode: 400,
          code: INVOICE_ERROR_CODES.INVOICE_REQUEST_INVALID,
          message: 'Invoice request parameters are invalid',
          details:
            details.length > 0
              ? details
              : [
                  {
                    field: path.includes('/invoices/') ? 'invoiceId' : 'request',
                    code: 'INVALID_REQUEST',
                    message: 'Invalid request parameter or payload',
                  },
                ],
        };
      }
    }

    return {
      statusCode: 500,
      code: INVOICE_ERROR_CODES.INVOICE_GENERATION_FAILED,
      message: 'An unexpected internal error occurred while processing the invoice request',
      details: [],
    };
  }

  private extractMappedDetails(rawResponse: string | object): InvoiceErrorDetail[] {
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
