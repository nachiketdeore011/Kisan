import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { AppException } from '../../../common/exceptions/app.exception';
import type { RequestWithCorrelationId } from '../../../common/middleware/correlation-id.middleware';
import { StructuredLoggerService } from '../../../shared/logger/structured-logger.service';

export interface WebhookErrorResponsePayload {
  statusCode: number;
  code: string;
  message: string;
}

@Catch()
export class WebhookExceptionFilter implements ExceptionFilter {
  constructor(private readonly logger: StructuredLoggerService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelationId>();
    const requestId = request.correlationId ?? 'unknown';

    const payload = this.normalizeWebhookException(exception);

    if (payload.statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.logStructured('error', {
        context: 'WebhookExceptionFilter',
        requestId,
        method: request.method,
        path: request.originalUrl ?? request.url,
        statusCode: payload.statusCode,
        errorCode: payload.code,
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'WebhookExceptionFilter',
        requestId,
        method: request.method,
        path: request.originalUrl ?? request.url,
        statusCode: payload.statusCode,
        errorCode: payload.code,
      });
    }

    response.status(payload.statusCode).json(payload);
  }

  private normalizeWebhookException(exception: unknown): WebhookErrorResponsePayload {
    if (exception instanceof AppException) {
      return {
        statusCode: exception.getStatus(),
        code: exception.errorCode,
        message: exception.message,
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      if (status === HttpStatus.PAYLOAD_TOO_LARGE) {
        return {
          statusCode: 413,
          code: 'WEBHOOK_PAYLOAD_TOO_LARGE',
          message: 'Webhook payload exceeds the permitted size',
        };
      }
      if (status === HttpStatus.UNSUPPORTED_MEDIA_TYPE) {
        return {
          statusCode: 415,
          code: 'WEBHOOK_CONTENT_TYPE_UNSUPPORTED',
          message: 'Unsupported webhook content type',
        };
      }
      if (status === HttpStatus.TOO_MANY_REQUESTS) {
        return {
          statusCode: 429,
          code: 'WEBHOOK_RATE_LIMITED',
          message: 'Webhook rate limit exceeded',
        };
      }
      if (status === HttpStatus.UNAUTHORIZED) {
        return {
          statusCode: 401,
          code: 'WEBHOOK_SIGNATURE_INVALID',
          message: 'Webhook signature verification failed',
        };
      }
      if (status === HttpStatus.NOT_FOUND) {
        return {
          statusCode: 404,
          code: 'WEBHOOK_PROVIDER_NOT_FOUND',
          message: 'Webhook provider not found',
        };
      }
      if (status === HttpStatus.BAD_REQUEST) {
        return {
          statusCode: 400,
          code: 'WEBHOOK_PAYLOAD_INVALID',
          message: 'Webhook payload is invalid',
        };
      }
    }

    return {
      statusCode: 503,
      code: 'WEBHOOK_TEMPORARILY_UNAVAILABLE',
      message: 'Webhook could not be accepted at this time',
    };
  }
}
