import { BadRequestException, ValidationPipe, type ValidationError } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { createRefundIntakeMiddleware } from './common/middleware/refund-intake.middleware';
import { createWebhookRawBodyMiddleware } from './common/middleware/webhook-raw-body.middleware';
import type { AppConfig } from './config/app.config';
import { setupSwagger } from './config/swagger.config';
import { StructuredLoggerService } from './shared/logger/structured-logger.service';

export interface StructuredValidationItem {
  field: string;
  constraints: Record<string, string>;
  messages: string[];
}

function flattenValidationErrors(
  errors: ValidationError[],
  parentPath = '',
): StructuredValidationItem[] {
  const result: StructuredValidationItem[] = [];
  for (const err of errors) {
    const fieldPath = parentPath ? `${parentPath}.${err.property}` : err.property;
    if (err.constraints && Object.keys(err.constraints).length > 0) {
      result.push({
        field: fieldPath,
        constraints: err.constraints,
        messages: Object.values(err.constraints),
      });
    }
    if (err.children && err.children.length > 0) {
      result.push(...flattenValidationErrors(err.children, fieldPath));
    }
  }
  return result;
}

export function configureApp(app: NestExpressApplication): AppConfig {
  const configService = app.get(ConfigService);
  const appCfg = configService.getOrThrow<AppConfig>('app');
  const logger = app.get(StructuredLoggerService);

  app.useLogger(logger);
  app.enableShutdownHooks();
  app.disable('x-powered-by');

  app.use(
    '/api/v1/webhooks/payments',
    createWebhookRawBodyMiddleware(appCfg.paymentWebhookBodyLimitBytes),
  );
  app.use(createRefundIntakeMiddleware(appCfg.refundRequestBodyLimitBytes));

  app.useBodyParser('json', { limit: appCfg.requestBodyLimit });
  app.useBodyParser('urlencoded', { extended: true, limit: appCfg.requestBodyLimit });

  app.use(
    helmet({
      contentSecurityPolicy:
        appCfg.environment === 'production'
          ? {
              directives: {
                defaultSrc: ["'none'"],
                frameAncestors: ["'none'"],
                baseUri: ["'none'"],
                formAction: ["'none'"],
              },
            }
          : false,
      hsts:
        appCfg.environment === 'production'
          ? { maxAge: 31536000, includeSubDomains: true, preload: true }
          : false,
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin) {
        callback(null, true);
        return;
      }

      if (appCfg.environment !== 'production' && appCfg.corsOrigins.includes('*')) {
        callback(null, true);
        return;
      }

      if (appCfg.corsOrigins.includes(origin)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'x-guest-order-token',
      'x-guest-cart-token',
      'x-csrf-token',
      'x-request-id',
      'x-correlation-id',
    ],
    exposedHeaders: ['x-request-id'],
  });

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors: ValidationError[]) => {
        const validationDetails = flattenValidationErrors(errors);
        const messages = validationDetails.flatMap((item) => item.messages);
        return new BadRequestException({
          statusCode: 400,
          message: messages.length > 0 ? messages : ['Validation failed'],
          error: 'Bad Request',
          validationDetails,
        });
      },
    }),
  );

  setupSwagger(app, appCfg);

  return appCfg;
}
