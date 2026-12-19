import { registerAs } from '@nestjs/config';
import type {
  EnvAuthCookieSameSite,
  EnvMockGatewayOutcome,
  EnvNotificationProvider,
  EnvPaymentMode,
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
  auth: {
    exposeDevOtp: boolean;
    accessTokenTtlSeconds: number;
    refreshTokenTtlSeconds: number;
    otpTtlSeconds: number;
    otpResendCooldownSeconds: number;
    otpMaxAttempts: number;
    otpLockMinutes: number;
    otpRateLimitMax: number;
    otpIpRateLimitMax: number;
    cookieEnabled: boolean;
    cookieSecure: boolean;
    cookieSameSite: EnvAuthCookieSameSite;
    cookieDomain?: string;
  };
  notifications: {
    emailProvider: EnvNotificationProvider;
    smsProvider: EnvNotificationProvider;
    whatsappProvider: EnvNotificationProvider;
    providerTimeoutMs: number;
    webhookSecret?: string;
    webhookToleranceSeconds: number;
  };
  paymentProvider: EnvPaymentProvider;
  paymentMode: EnvPaymentMode;
  paymentHttpTimeoutMs: number;
  razorpay: {
    keyId?: string;
    keySecret?: string;
    webhookSecret?: string;
    apiBaseUrl: string;
  };
  cashfree: {
    appId?: string;
    secretKey?: string;
    webhookSecret?: string;
    apiVersion: string;
    apiBaseUrl: string;
    returnUrl?: string;
  };
  reconciliationTolerancePaise: number;
  paymentWebhookReplayToleranceSeconds: number;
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
  const paymentMode =
    (process.env.PAYMENT_MODE as EnvPaymentMode | undefined) ??
    (environment === 'production' ? 'PRODUCTION' : 'SANDBOX');
  const paymentHttpTimeoutMs = Number(process.env.PAYMENT_HTTP_TIMEOUT_MS ?? '10000');
  const razorpay = {
    keyId: process.env.RAZORPAY_KEY_ID?.trim() || undefined,
    keySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || undefined,
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || undefined,
    apiBaseUrl: process.env.RAZORPAY_API_BASE_URL?.trim() || 'https://api.razorpay.com/v1',
  };
  const cashfree = {
    appId: process.env.CASHFREE_APP_ID?.trim() || undefined,
    secretKey: process.env.CASHFREE_SECRET_KEY?.trim() || undefined,
    webhookSecret: process.env.CASHFREE_WEBHOOK_SECRET?.trim() || undefined,
    apiVersion: process.env.CASHFREE_API_VERSION?.trim() || '2023-08-01',
    apiBaseUrl:
      process.env.CASHFREE_API_BASE_URL?.trim() ||
      (paymentMode === 'PRODUCTION'
        ? 'https://api.cashfree.com/pg'
        : 'https://sandbox.cashfree.com/pg'),
    returnUrl: process.env.CASHFREE_RETURN_URL?.trim() || undefined,
  };
  const reconciliationTolerancePaise = Number(process.env.RECONCILIATION_TOLERANCE_PAISE ?? '0');
  const paymentWebhookReplayToleranceSeconds = Number(
    process.env.PAYMENT_WEBHOOK_REPLAY_TOLERANCE_SECONDS ?? '300',
  );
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
  const defaultNotifProvider: EnvNotificationProvider = isLocalDevOrTest ? 'MOCK' : 'UNCONFIGURED';
  const cookieSecureEnv = process.env.AUTH_COOKIE_SECURE?.trim();
  const auth = {
    exposeDevOtp: environment !== 'production' && process.env.AUTH_EXPOSE_DEV_OTP === 'true',
    accessTokenTtlSeconds: Number(process.env.AUTH_ACCESS_TOKEN_TTL_SECONDS ?? '900'),
    refreshTokenTtlSeconds: Number(process.env.AUTH_REFRESH_TOKEN_TTL_SECONDS ?? String(30 * 24 * 60 * 60)),
    otpTtlSeconds: Number(process.env.AUTH_OTP_TTL_SECONDS ?? '300'),
    otpResendCooldownSeconds: Number(process.env.AUTH_OTP_RESEND_COOLDOWN_SECONDS ?? '30'),
    otpMaxAttempts: Number(process.env.AUTH_OTP_MAX_ATTEMPTS ?? '5'),
    otpLockMinutes: Number(process.env.AUTH_OTP_LOCK_MINUTES ?? '15'),
    otpRateLimitMax: Number(process.env.AUTH_OTP_RATE_LIMIT_MAX ?? '5'),
    otpIpRateLimitMax: Number(process.env.AUTH_OTP_IP_RATE_LIMIT_MAX ?? '20'),
    cookieEnabled: process.env.AUTH_COOKIE_ENABLED !== 'false',
    cookieSecure:
      cookieSecureEnv !== undefined ? cookieSecureEnv === 'true' : !isLocalDevOrTest,
    cookieSameSite:
      (process.env.AUTH_COOKIE_SAME_SITE?.trim().toLowerCase() as EnvAuthCookieSameSite | undefined) ??
      'lax',
    cookieDomain: process.env.AUTH_COOKIE_DOMAIN?.trim() || undefined,
  };
  const notifications = {
    emailProvider:
      (process.env.EMAIL_PROVIDER?.trim().toUpperCase() as EnvNotificationProvider | undefined) ??
      defaultNotifProvider,
    smsProvider:
      (process.env.SMS_PROVIDER?.trim().toUpperCase() as EnvNotificationProvider | undefined) ??
      defaultNotifProvider,
    whatsappProvider:
      (process.env.WHATSAPP_PROVIDER?.trim().toUpperCase() as EnvNotificationProvider | undefined) ??
      defaultNotifProvider,
    providerTimeoutMs: Number(process.env.NOTIFICATION_PROVIDER_TIMEOUT_MS ?? '5000'),
    webhookSecret: process.env.NOTIFICATION_WEBHOOK_SECRET?.trim() || undefined,
    webhookToleranceSeconds: Number(process.env.NOTIFICATION_WEBHOOK_TOLERANCE_SECONDS ?? '300'),
  };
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
    auth,
    notifications,
    paymentProvider,
    paymentMode,
    paymentHttpTimeoutMs,
    razorpay,
    cashfree,
    reconciliationTolerancePaise,
    paymentWebhookReplayToleranceSeconds,
    mockPaymentDefaultOutcome,
    redisUrl,
    paymentMockWebhookSecret,
    paymentMockWebhookToleranceSeconds,
    paymentWebhookBodyLimitBytes,
    refundRequestBodyLimitBytes,
    minio,
  };
});
