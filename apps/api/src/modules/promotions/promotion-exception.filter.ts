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
  PROMOTION_ERROR_CODES,
  type PromotionErrorCode,
  type PromotionErrorDetail,
  PromotionException,
} from './promotion-errors';

export interface PromotionErrorEnvelope {
  statusCode: number;
  code: PromotionErrorCode | string;
  message: string;
  details: PromotionErrorDetail[];
  requestId: string;
  timestamp: string;
}

@Catch()
export class PromotionExceptionFilter implements ExceptionFilter {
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
        context: 'PromotionExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.campaignId ? { campaignId: params.campaignId } : {}),
        ...(params?.couponId ? { couponId: params.couponId } : {}),
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'PromotionExceptionFilter',
        requestId,
        method,
        path: rawPath,
        statusCode: normalized.statusCode,
        errorCode: normalized.code,
        ...(params?.campaignId ? { campaignId: params.campaignId } : {}),
        ...(params?.couponId ? { couponId: params.couponId } : {}),
      });
    }

    const body: PromotionErrorEnvelope = {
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
    code: PromotionErrorCode | string;
    message: string;
    details: PromotionErrorDetail[];
  } {
    if (exception instanceof PromotionException) {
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
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (typeof rawResponse === 'object' && rawResponse !== null) {
        const resObj = rawResponse as {
          message?: unknown;
          validationErrors?: StructuredValidationItem[];
          validationDetails?: StructuredValidationItem[];
          code?: string;
        };

        const validationErrors =
          Array.isArray(resObj.validationDetails)
            ? resObj.validationDetails
            : Array.isArray(resObj.validationErrors)
              ? resObj.validationErrors
              : null;

        if (validationErrors) {
          const codeFieldError = validationErrors.find((item) => item.field === 'code');
          let errorCode: PromotionErrorCode = PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID;
          if (codeFieldError) {
            const rawConstraints = Object.values(codeFieldError.constraints ?? {});
            const joined = rawConstraints.map(String).join(' ').toLowerCase();
            errorCode =
              joined.includes('should not be empty') || joined.includes('must be a string')
                ? PROMOTION_ERROR_CODES.COUPON_CODE_REQUIRED
                : joined.includes('match') || joined.includes('regular expression')
                  ? PROMOTION_ERROR_CODES.COUPON_CODE_INVALID
                  : PROMOTION_ERROR_CODES.COUPON_CODE_INVALID;
          }

          return {
            statusCode: HttpStatus.BAD_REQUEST,
            code: errorCode,
            message:
              errorCode === PROMOTION_ERROR_CODES.COUPON_CODE_REQUIRED
                ? 'Coupon code is required'
                : errorCode === PROMOTION_ERROR_CODES.COUPON_CODE_INVALID
                  ? 'Coupon code format is invalid'
                  : 'Promotion request validation failed',
            details: validationErrors.map((item) => ({
              field: item.field,
              code: 'INVALID_VALUE',
              message: Object.values(item.constraints ?? {})[0] ?? 'Invalid value',
            })),
          };
        }

        if (status === HttpStatus.NOT_FOUND) {
          return {
            statusCode: HttpStatus.NOT_FOUND,
            code: PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
            message: 'Promotion resource could not be found',
            details: [],
          };
        }

        if (status === HttpStatus.BAD_REQUEST) {
          return {
            statusCode: HttpStatus.BAD_REQUEST,
            code: resObj.code ?? PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
            message:
              typeof resObj.message === 'string' ? resObj.message : 'Invalid promotion request',
            details: [],
          };
        }
      }

      if (status === HttpStatus.TOO_MANY_REQUESTS) {
        return {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          code: PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
          message: 'Too many coupon validation requests; please retry shortly',
          details: [],
        };
      }

      return {
        statusCode: status,
        code:
          status >= HttpStatus.INTERNAL_SERVER_ERROR
            ? PROMOTION_ERROR_CODES.PROMOTION_PROCESSING_FAILED
            : PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
        message:
          status >= HttpStatus.INTERNAL_SERVER_ERROR
            ? 'An unexpected error occurred while processing promotion operation'
            : exception.message,
        details: [],
      };
    }

    const prismaCode =
      typeof exception === 'object' && exception !== null && 'code' in exception
        ? (exception as { code?: unknown }).code
        : undefined;

    if (prismaCode === 'P2002') {
      return {
        statusCode: HttpStatus.CONFLICT,
        code: PROMOTION_ERROR_CODES.PROMOTION_USAGE_CONFLICT,
        message: 'Promotion operation conflicts with an existing record',
        details: [],
      };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      code: PROMOTION_ERROR_CODES.PROMOTION_PROCESSING_FAILED,
      message: 'An unexpected error occurred while processing promotion operation',
      details: [],
    };
  }
}
