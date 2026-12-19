import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import type { AppConfig } from '../../config/app.config';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import { AppException } from '../exceptions/app.exception';
import type { RequestWithCorrelationId } from '../middleware/correlation-id.middleware';

export interface ErrorResponsePayload {
  statusCode: number;
  errorCode: string;
  message: string | string[];
  requestId: string;
  timestamp: string;
}

const STATUS_TO_ERROR_CODE: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'VALIDATION_ERROR',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.INTERNAL_SERVER_ERROR]: 'INTERNAL_SERVER_ERROR',
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly logger: StructuredLoggerService,
    private readonly configService: ConfigService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<RequestWithCorrelationId>();

    const appConfig = this.configService.get<AppConfig>('app');
    const isProduction = appConfig?.environment === 'production';
    const requestId = request.correlationId ?? 'unknown';
    const timestamp = new Date().toISOString();

    const { statusCode, errorCode, message } = this.normalizeException(exception, isProduction);

    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.logStructured('error', {
        context: 'AllExceptionsFilter',
        requestId,
        method: request.method,
        path: request.originalUrl ?? request.url,
        statusCode,
        errorCode,
        errorName: exception instanceof Error ? exception.name : 'UnknownError',
        errorMessage: exception instanceof Error ? exception.message : 'Unexpected failure',
      });
    } else {
      this.logger.logStructured('warn', {
        context: 'AllExceptionsFilter',
        requestId,
        method: request.method,
        path: request.originalUrl ?? request.url,
        statusCode,
        errorCode,
      });
    }

    const body: ErrorResponsePayload = {
      statusCode,
      errorCode,
      message,
      requestId,
      timestamp,
    };

    response.status(statusCode).json(body);
  }

  private normalizeException(
    exception: unknown,
    isProduction: boolean,
  ): { statusCode: number; errorCode: string; message: string | string[] } {
    if (exception instanceof AppException) {
      return {
        statusCode: exception.getStatus(),
        errorCode: exception.errorCode,
        message: exception.message,
      };
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const rawResponse = exception.getResponse();

      let message: string | string[] = exception.message;
      let errorCode = STATUS_TO_ERROR_CODE[statusCode] ?? 'HTTP_ERROR';

      if (typeof rawResponse === 'object' && rawResponse !== null) {
        const record = rawResponse as Record<string, unknown>;
        if (typeof record.message === 'string' || Array.isArray(record.message)) {
          message = record.message as string | string[];
        }
        if (statusCode === HttpStatus.BAD_REQUEST && Array.isArray(record.message)) {
          errorCode = 'VALIDATION_ERROR';
        }
      }

      if (isProduction && statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
        message = 'An unexpected internal error occurred.';
      }

      return { statusCode, errorCode, message };
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      errorCode: 'INTERNAL_SERVER_ERROR',
      message: isProduction
        ? 'An unexpected internal error occurred.'
        : exception instanceof Error
          ? exception.message
          : 'An unexpected internal error occurred.',
    };
  }
}
