import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import type { StructuredValidationItem } from '../../../app.setup';
import { AppException } from '../../../common/exceptions/app.exception';
import type { RequestWithCorrelationId } from '../../../common/middleware/correlation-id.middleware';
import { StructuredLoggerService } from '../../../shared/logger/structured-logger.service';
import {
  REFUND_ERROR_CODES,
  type RefundErrorCode,
  type RefundErrorDetail,
  RefundException,
} from './refund-errors';

export interface RefundErrorEnvelope {
  statusCode: number;
  code: RefundErrorCode | string;
  message: string;
  details: RefundErrorDetail[];
  requestId: string;
  timestamp: string;
}

@Catch()
export class RefundExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: StructuredLoggerService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelationId>();
    const requestId = request.correlationId ?? 'unknown';
    const timestamp = new Date().toISOString();
    const method = request.method;
    const rawPath = (request.originalUrl ?? request.url).split('?')[0] ?? '';

    const normalized = this.normalizeException(exception, method, rawPath);
    const params = request.params as Record<string, string | undefined> | undefined;
    const refundId = params?.refundId;
    const orderId = params?.orderId;

    if (normalized.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.logStructured('error', {
        context: 'RefundExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(refundId ? { refundId } : {}),
        ...(orderId ? { orderId } : {}),
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'RefundExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(refundId ? { refundId } : {}),
        ...(orderId ? { orderId } : {}),
      });
    }

    const body: RefundErrorEnvelope = {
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
    method: string,
    path: string,
  ): {
    statusCode: number;
    code: RefundErrorCode | string;
    message: string;
    details: RefundErrorDetail[];
  } {
    if (exception instanceof RefundException) {
      return {
        statusCode: exception.getStatus(),
        code: exception.errorCode,
        message: exception.message,
        details: exception.details,
      };
    }

    if (exception instanceof AppException) {
      const statusCode = exception.getStatus();
      const message =
        exception.errorCode === REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED
          ? this.getMissingAuthMessage(method, path)
          : exception.message;
      return {
        statusCode,
        code: exception.errorCode,
        message,
        details: [],
      };
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (statusCode === HttpStatus.UNAUTHORIZED) {
        return {
          statusCode: 401,
          code: REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED,
          message: this.getMissingAuthMessage(method, path),
          details: [],
        };
      }

      if (statusCode === HttpStatus.FORBIDDEN) {
        return {
          statusCode: 403,
          code: REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED,
          message: 'You do not have permission to perform this refund operation',
          details: [],
        };
      }

      if (statusCode === HttpStatus.NOT_FOUND) {
        return {
          statusCode: 404,
          code: REFUND_ERROR_CODES.REFUND_NOT_FOUND,
          message: 'The requested refund resource was not found',
          details: [],
        };
      }

      if (statusCode === HttpStatus.PAYLOAD_TOO_LARGE) {
        return {
          statusCode: 413,
          code: REFUND_ERROR_CODES.REFUND_REQUEST_TOO_LARGE,
          message: 'Request payload exceeds permitted size limit',
          details: [],
        };
      }

      if (statusCode === HttpStatus.UNSUPPORTED_MEDIA_TYPE) {
        return {
          statusCode: 415,
          code: REFUND_ERROR_CODES.REFUND_CONTENT_TYPE_UNSUPPORTED,
          message: 'Unsupported content type',
          details: [],
        };
      }

      if (statusCode === HttpStatus.TOO_MANY_REQUESTS) {
        return {
          statusCode: 429,
          code: REFUND_ERROR_CODES.RATE_LIMIT_EXCEEDED,
          message: 'Rate limit exceeded for refund operations',
          details: [],
        };
      }

      if (statusCode === HttpStatus.BAD_REQUEST) {
        return this.mapValidationErrorResponse(rawResponse, method, path);
      }

      if (statusCode === HttpStatus.SERVICE_UNAVAILABLE) {
        return {
          statusCode: 503,
          code: REFUND_ERROR_CODES.SERVICE_TEMPORARILY_UNAVAILABLE,
          message: 'Refund service is temporarily unavailable',
          details: [],
        };
      }
    }

    return {
      statusCode: 500,
      code: REFUND_ERROR_CODES.INTERNAL_SERVER_ERROR,
      message: 'An unexpected internal error occurred',
      details: [],
    };
  }

  private mapValidationErrorResponse(
    rawResponse: string | object,
    method: string,
    path: string,
  ): {
    statusCode: number;
    code: RefundErrorCode;
    message: string;
    details: RefundErrorDetail[];
  } {
    if (method === 'GET') {
      const details = this.extractMappedDetails(rawResponse);
      const fallbackField = path.includes('/orders/')
        ? 'orderId'
        : path.includes('/refunds/')
          ? 'refundId'
          : 'query';
      return {
        statusCode: 400,
        code: REFUND_ERROR_CODES.REFUND_QUERY_INVALID,
        message: 'Refund query parameters are invalid',
        details:
          details.length > 0
            ? details
            : [
                {
                  field: fallbackField,
                  code: fallbackField === 'query' ? 'INVALID_QUERY' : 'INVALID_IDENTIFIER',
                  message: 'Invalid identifier or query parameter',
                },
              ],
      };
    }

    const details = this.extractMappedDetails(rawResponse);
    const whitelistIssue = this.findRawConstraint(rawResponse, 'whitelistValidation');

    if (path.endsWith('/approve')) {
      if (whitelistIssue) {
        return {
          statusCode: 400,
          code: REFUND_ERROR_CODES.REFUND_REQUEST_INVALID,
          message: 'Approval request contains invalid or unexpected fields',
          details,
        };
      }
      const hasReasonError = details.some((d) => d.field === 'reason');
      return {
        statusCode: 400,
        code: hasReasonError
          ? REFUND_ERROR_CODES.REFUND_APPROVAL_REASON_REQUIRED
          : REFUND_ERROR_CODES.REFUND_REQUEST_INVALID,
        message: hasReasonError
          ? 'A valid approval reason is required'
          : 'Approval request payload is invalid',
        details:
          details.length > 0
            ? details
            : [
                {
                  field: 'refundId',
                  code: 'INVALID_IDENTIFIER',
                  message: 'Refund ID must be a valid UUID',
                },
              ],
      };
    }

    if (path.endsWith('/reject')) {
      if (whitelistIssue) {
        return {
          statusCode: 400,
          code: REFUND_ERROR_CODES.REFUND_REQUEST_INVALID,
          message: 'Rejection request contains invalid or unexpected fields',
          details,
        };
      }
      const hasReasonError = details.some((d) => d.field === 'reason');
      return {
        statusCode: 400,
        code: hasReasonError
          ? REFUND_ERROR_CODES.REFUND_REJECTION_REASON_REQUIRED
          : REFUND_ERROR_CODES.REFUND_REQUEST_INVALID,
        message: hasReasonError
          ? 'A valid rejection reason is required'
          : 'Rejection request payload is invalid',
        details:
          details.length > 0
            ? details
            : [
                {
                  field: 'refundId',
                  code: 'INVALID_IDENTIFIER',
                  message: 'Refund ID must be a valid UUID',
                },
              ],
      };
    }

    if (whitelistIssue) {
      return {
        statusCode: 400,
        code: REFUND_ERROR_CODES.REFUND_REQUEST_INVALID,
        message: 'Refund request contains invalid or unexpected fields',
        details,
      };
    }

    const amountDetail = details.find((d) => d.field === 'amountPaise');
    if (amountDetail) {
      if (amountDetail.code === 'REQUIRED') {
        return {
          statusCode: 400,
          code: REFUND_ERROR_CODES.REFUND_AMOUNT_REQUIRED,
          message: 'Refund amount is required',
          details,
        };
      }
      return {
        statusCode: 400,
        code: REFUND_ERROR_CODES.REFUND_AMOUNT_INVALID,
        message: 'The requested refund amount is invalid',
        details,
      };
    }

    const currencyDetail = details.find((d) => d.field === 'currency');
    if (currencyDetail) {
      return {
        statusCode: 400,
        code: REFUND_ERROR_CODES.REFUND_CURRENCY_UNSUPPORTED,
        message: 'Requested refund currency is not supported',
        details,
      };
    }

    const reasonDetail = details.find((d) => d.field === 'reason');
    if (reasonDetail) {
      if (reasonDetail.code === 'REQUIRED') {
        return {
          statusCode: 400,
          code: REFUND_ERROR_CODES.REFUND_REASON_REQUIRED,
          message: 'Refund reason is required',
          details,
        };
      }
      return {
        statusCode: 400,
        code: REFUND_ERROR_CODES.REFUND_REASON_INVALID,
        message: 'Refund reason is invalid or outside permitted limits',
        details,
      };
    }

    const noteDetail = details.find((d) => d.field === 'note');
    if (noteDetail) {
      return {
        statusCode: 400,
        code: REFUND_ERROR_CODES.REFUND_NOTE_INVALID,
        message: 'Internal note is invalid or exceeds permitted length',
        details,
      };
    }

    return {
      statusCode: 400,
      code: REFUND_ERROR_CODES.REFUND_REQUEST_INVALID,
      message: 'Refund request is invalid',
      details:
        details.length > 0
          ? details
          : [
              {
                field: path.includes('/orders/') ? 'orderId' : 'request',
                code: path.includes('/orders/') ? 'INVALID_IDENTIFIER' : 'INVALID_REQUEST',
                message: path.includes('/orders/')
                  ? 'Order ID must be a valid UUID'
                  : 'Request payload is invalid',
              },
            ],
    };
  }

  private getMissingAuthMessage(method: string, path: string): string {
    if (method === 'POST' && path.endsWith('/approve')) {
      return 'Authentication is required to approve refunds';
    }
    if (method === 'POST' && path.endsWith('/reject')) {
      return 'Authentication is required to reject refunds';
    }
    if (method === 'POST' && path.includes('/orders/')) {
      return 'Authentication is required to create a refund request';
    }
    if (method === 'GET' && path.includes('/admin/refunds/')) {
      return 'Authentication is required to view refund details';
    }
    if (method === 'GET' && path.endsWith('/admin/refunds')) {
      return 'Authentication is required to list refunds';
    }
    if (method === 'GET' && path.includes('/orders/')) {
      return 'Customer authentication or secure guest-order verification is required';
    }
    return 'Authentication is required to access this resource';
  }

  private extractMappedDetails(rawResponse: string | object): RefundErrorDetail[] {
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
      let detailCode = 'INVALID_VALUE';
      if (constraintKeys.includes('isDefined') || constraintKeys.includes('isNotEmpty')) {
        detailCode = 'REQUIRED';
      } else if (constraintKeys.includes('min') || constraintKeys.includes('isInt')) {
        detailCode = item.field === 'amountPaise' ? 'MINIMUM_VALUE' : 'INVALID_VALUE';
      } else if (
        constraintKeys.includes('isIn') ||
        constraintKeys.includes('isSupportedCurrency')
      ) {
        detailCode = 'UNSUPPORTED_CURRENCY';
      } else if (constraintKeys.includes('isLength') || constraintKeys.includes('maxLength')) {
        detailCode = 'INVALID_LENGTH';
      } else if (constraintKeys.includes('whitelistValidation')) {
        detailCode = 'UNEXPECTED_FIELD';
      }

      return {
        field: item.field,
        code: detailCode,
        message: item.messages[0] ?? 'Invalid value',
      };
    });
  }

  private findRawConstraint(rawResponse: string | object, constraintKey: string): boolean {
    if (typeof rawResponse !== 'object' || rawResponse === null) {
      return false;
    }
    const items = (rawResponse as { validationDetails?: StructuredValidationItem[] })
      .validationDetails;
    if (!Array.isArray(items)) {
      return false;
    }
    return items.some((item) =>
      Object.prototype.hasOwnProperty.call(item.constraints, constraintKey),
    );
  }
}
