import { registerAs } from '@nestjs/config';
import type {
  EnvMockGatewayOutcome,
  EnvPaymentProvider,
  LogLevel,
  NodeEnvironment,
} from './env.schema';

export interface AppConfig {
  environment: NodeEnvironment;
  port: number;
  name: string;
  version: string;
  corsOrigins: string[];
  swaggerEnabled: boolean;
  requestBodyLimit: string;
  logLevel: LogLevel;
  databaseUrl?: string;
  authTokenSecret?: string;
  paymentProvider: EnvPaymentProvider;
  mockPaymentDefaultOutcome: EnvMockGatewayOutcome;
  redisUrl?: string;
  paymentMockWebhookSecret?: string;
  paymentMockWebhookToleranceSeconds: number;
  paymentWebhookBodyLimitBytes: number;
  refundRequestBodyLimitBytes: number;
  minio: {
    endpoint?: string;
    port: number;
    useSsl: boolean;
    accessKey?: string;
    secretKey?: string;
    invoicesBucket: string;
    supportBucket: string;
  };
}

export const appConfig = registerAs('app', (): AppConfig => {
  const environment = (process.env.NODE_ENV as NodeEnvironment | undefined) ?? 'development';
  const rawOrigins = process.env.CORS_ORIGINS ?? process.env.CORS_ORIGIN ?? 'http://localhost:3000';
  const corsOrigins = rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const explicitSwagger = process.env.SWAGGER_ENABLED;
  const swaggerEnabled =
    environment !== 'production' &&
    (explicitSwagger !== undefined ? explicitSwagger === 'true' : environment !== 'staging');

  const rawPort = process.env.PORT ?? process.env.API_PORT ?? '4000';
  const databaseUrl = process.env.DATABASE_URL?.trim() || undefined;
  const authTokenSecret = process.env.AUTH_TOKEN_SECRET?.trim() || undefined;
  const paymentProvider =
    (process.env.PAYMENT_PROVIDER as EnvPaymentProvider | undefined) ?? 'MOCK';
  const mockPaymentDefaultOutcome =
    (process.env.MOCK_PAYMENT_DEFAULT_OUTCOME as EnvMockGatewayOutcome | undefined) ?? 'CREATED';
  const redisUrl =
    process.env.REDIS_URL?.trim() ||
    (environment === 'development' || environment === 'test'
      ? 'redis://localhost:6379'
      : undefined);
  const paymentMockWebhookSecret = process.env.PAYMENT_MOCK_WEBHOOK_SECRET?.trim() || undefined;
  const paymentMockWebhookToleranceSeconds = Number(
    process.env.PAYMENT_MOCK_WEBHOOK_TOLERANCE_SECONDS ?? '300',
  );
  const paymentWebhookBodyLimitBytes = Number(
    process.env.PAYMENT_WEBHOOK_BODY_LIMIT_BYTES ?? String(256 * 1024),
  );
  const refundRequestBodyLimitBytes = Number(
    process.env.REFUND_REQUEST_BODY_LIMIT_BYTES ?? String(256 * 1024),
  );
  const isLocalDevOrTest = environment === 'development' || environment === 'test';
  const minio = {
    endpoint: process.env.MINIO_ENDPOINT?.trim() || (isLocalDevOrTest ? '127.0.0.1' : undefined),
    port: Number(process.env.MINIO_PORT ?? '9000'),
    useSsl: process.env.MINIO_USE_SSL === 'true',
    accessKey:
      process.env.MINIO_ACCESS_KEY?.trim() ||
      process.env.MINIO_ROOT_USER?.trim() ||
      (isLocalDevOrTest ? 'kisan_minio_dev' : undefined),
    secretKey:
      process.env.MINIO_SECRET_KEY?.trim() ||
      process.env.MINIO_ROOT_PASSWORD?.trim() ||
      (isLocalDevOrTest ? 'kisan_minio_dev_password' : undefined),
    invoicesBucket: process.env.MINIO_INVOICES_BUCKET?.trim() || 'kisan-invoices-private',
    supportBucket: process.env.MINIO_SUPPORT_BUCKET?.trim() || 'kisan-support-private',
  };

  return {
    environment,
    port: Number(rawPort),
    name: process.env.APP_NAME?.trim() || 'Natural Foods Commerce API',
    version: process.env.APP_VERSION?.trim() || '0.1.0',
    corsOrigins,
    swaggerEnabled,
    requestBodyLimit: process.env.REQUEST_BODY_LIMIT?.trim() || '1mb',
    logLevel: (process.env.LOG_LEVEL as LogLevel | undefined) ?? 'info',
    databaseUrl,
    authTokenSecret,
    paymentProvider,
    mockPaymentDefaultOutcome,
    redisUrl,
    paymentMockWebhookSecret,
    paymentMockWebhookToleranceSeconds,
    paymentWebhookBodyLimitBytes,
    refundRequestBodyLimitBytes,
    minio,
  };
});
