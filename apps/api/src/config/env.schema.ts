import { z } from 'zod';

export const NODE_ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const;
export type NodeEnvironment = (typeof NODE_ENVIRONMENTS)[number];

export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const PAYMENT_PROVIDERS = ['RAZORPAY', 'CASHFREE', 'MOCK'] as const;
export type EnvPaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_MODES = ['SANDBOX', 'PRODUCTION'] as const;
export type EnvPaymentMode = (typeof PAYMENT_MODES)[number];

export const NOTIFICATION_PROVIDERS = ['MOCK', 'UNCONFIGURED'] as const;
export type EnvNotificationProvider = (typeof NOTIFICATION_PROVIDERS)[number];

export const AUTH_COOKIE_SAME_SITE_VALUES = ['lax', 'strict', 'none'] as const;
export type EnvAuthCookieSameSite = (typeof AUTH_COOKIE_SAME_SITE_VALUES)[number];

export const MOCK_GATEWAY_OUTCOMES = [
  'CREATED',
  'PENDING',
  'SUCCESS',
  'FAILED',
  'EXPIRED',
  'CANCELLED',
] as const;
export type EnvMockGatewayOutcome = (typeof MOCK_GATEWAY_OUTCOMES)[number];

const POSTGRES_URL_PATTERN = /^postgres(ql)?:\/\/.+/i;
const REDIS_URL_PATTERN = /^rediss?:\/\/.+/i;

const envSchema = z
  .object({
    NODE_ENV: z.enum(NODE_ENVIRONMENTS).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).optional(),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    APP_NAME: z.string().trim().min(1).default('Natural Foods Commerce API'),
    APP_VERSION: z.string().trim().min(1).default('0.1.0'),
    CORS_ORIGINS: z.string().trim().optional(),
    CORS_ORIGIN: z.string().trim().optional(),
    SWAGGER_ENABLED: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    REQUEST_BODY_LIMIT: z
      .string()
      .trim()
      .regex(/^\d+(b|kb|mb)$/i, 'REQUEST_BODY_LIMIT must look like 512kb or 1mb')
      .default('1mb'),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    DATABASE_URL: z
      .string()
      .trim()
      .regex(POSTGRES_URL_PATTERN, 'DATABASE_URL must be a valid PostgreSQL connection string')
      .optional(),
    DIRECT_URL: z
      .string()
      .trim()
      .regex(POSTGRES_URL_PATTERN, 'DIRECT_URL must be a valid PostgreSQL connection string')
      .optional(),
    AUTH_TOKEN_SECRET: z
      .string()
      .trim()
      .min(32, 'AUTH_TOKEN_SECRET must be at least 32 characters when provided')
      .optional(),
    AUTH_EXPOSE_DEV_OTP: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? false : value === 'true')),
    AUTH_ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
    AUTH_REFRESH_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(90 * 24 * 60 * 60)
      .default(30 * 24 * 60 * 60),
    AUTH_OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
    AUTH_OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(300).default(30),
    AUTH_OTP_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
    AUTH_OTP_LOCK_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    AUTH_OTP_RATE_LIMIT_MAX: z.coerce.number().int().min(2).max(20).default(5),
    AUTH_OTP_IP_RATE_LIMIT_MAX: z.coerce.number().int().min(5).max(100).default(20),
    AUTH_COOKIE_ENABLED: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? true : value === 'true')),
    AUTH_COOKIE_SECURE: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    AUTH_COOKIE_SAME_SITE: z.enum(AUTH_COOKIE_SAME_SITE_VALUES).default('lax'),
    AUTH_COOKIE_DOMAIN: z.string().trim().min(1).optional(),
    EMAIL_PROVIDER: z.enum(NOTIFICATION_PROVIDERS).optional(),
    SMS_PROVIDER: z.enum(NOTIFICATION_PROVIDERS).optional(),
    WHATSAPP_PROVIDER: z.enum(NOTIFICATION_PROVIDERS).optional(),
    NOTIFICATION_PROVIDER_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
    NOTIFICATION_WEBHOOK_SECRET: z
      .string()
      .trim()
      .min(32, 'NOTIFICATION_WEBHOOK_SECRET must be at least 32 characters when provided')
      .optional(),
    NOTIFICATION_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    PAYMENT_PROVIDER: z.enum(PAYMENT_PROVIDERS).optional(),
    PAYMENT_MODE: z.enum(PAYMENT_MODES).optional(),
    PAYMENT_HTTP_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(10000),
    MOCK_PAYMENT_DEFAULT_OUTCOME: z.enum(MOCK_GATEWAY_OUTCOMES).default('CREATED'),
    RAZORPAY_KEY_ID: z.string().trim().min(1).optional(),
    RAZORPAY_KEY_SECRET: z.string().trim().min(1).optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().trim().min(1).optional(),
    RAZORPAY_API_BASE_URL: z.string().trim().url().optional(),
    CASHFREE_APP_ID: z.string().trim().min(1).optional(),
    CASHFREE_SECRET_KEY: z.string().trim().min(1).optional(),
    CASHFREE_WEBHOOK_SECRET: z.string().trim().min(1).optional(),
    CASHFREE_API_VERSION: z.string().trim().min(1).default('2023-08-01'),
    CASHFREE_API_BASE_URL: z.string().trim().url().optional(),
    CASHFREE_RETURN_URL: z.string().trim().url().optional(),
    RECONCILIATION_TOLERANCE_PAISE: z.coerce.number().int().min(0).max(100).default(0),
    PAYMENT_WEBHOOK_REPLAY_TOLERANCE_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(3600)
      .default(300),
    REDIS_URL: z
      .string()
      .trim()
      .regex(REDIS_URL_PATTERN, 'REDIS_URL must be a valid Redis connection string')
      .optional(),
    PAYMENT_MOCK_WEBHOOK_SECRET: z
      .string()
      .trim()
      .min(32, 'PAYMENT_MOCK_WEBHOOK_SECRET must be at least 32 characters when provided')
      .optional(),
    PAYMENT_MOCK_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
    PAYMENT_WEBHOOK_BODY_LIMIT_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(5 * 1024 * 1024)
      .default(256 * 1024),
    REFUND_REQUEST_BODY_LIMIT_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(5 * 1024 * 1024)
      .default(256 * 1024),
    MINIO_ENDPOINT: z.string().trim().min(1).optional(),
    MINIO_PORT: z.coerce.number().int().min(1).max(65535).default(9000),
    MINIO_USE_SSL: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    MINIO_ACCESS_KEY: z.string().trim().min(1).optional(),
    MINIO_SECRET_KEY: z.string().trim().min(1).optional(),
    MINIO_INVOICES_BUCKET: z.string().trim().min(3).max(63).default('kisan-invoices-private'),
    MINIO_SUPPORT_BUCKET: z.string().trim().min(3).max(63).default('kisan-support-private'),
  })
  .superRefine((data, ctx) => {
    const rawOrigins = data.CORS_ORIGINS ?? data.CORS_ORIGIN ?? '';
    const origins = rawOrigins
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean);

    if (data.NODE_ENV === 'production') {
      if (origins.length === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'CORS_ORIGINS must define at least one allowed origin in production.',
        });
      }

      if (origins.includes('*')) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: 'Wildcard (*) CORS origin is not permitted in production.',
        });
      }

      if (!data.PAYMENT_PROVIDER || data.PAYMENT_PROVIDER === 'MOCK') {
        ctx.addIssue({
          code: 'custom',
          path: ['PAYMENT_PROVIDER'],
          message:
            'MOCK payment provider cannot be used in production; configure a real PAYMENT_PROVIDER.',
        });
      }

      if (data.PAYMENT_PROVIDER === 'RAZORPAY') {
        if (!data.RAZORPAY_KEY_ID) {
          ctx.addIssue({
            code: 'custom',
            path: ['RAZORPAY_KEY_ID'],
            message: 'RAZORPAY_KEY_ID is required in production when PAYMENT_PROVIDER=RAZORPAY.',
          });
        }
        if (!data.RAZORPAY_KEY_SECRET) {
          ctx.addIssue({
            code: 'custom',
            path: ['RAZORPAY_KEY_SECRET'],
            message: 'RAZORPAY_KEY_SECRET is required in production when PAYMENT_PROVIDER=RAZORPAY.',
          });
        }
        if (!data.RAZORPAY_WEBHOOK_SECRET) {
          ctx.addIssue({
            code: 'custom',
            path: ['RAZORPAY_WEBHOOK_SECRET'],
            message:
              'RAZORPAY_WEBHOOK_SECRET is required in production when PAYMENT_PROVIDER=RAZORPAY.',
          });
        }
      }

      if (data.PAYMENT_PROVIDER === 'CASHFREE') {
        if (!data.CASHFREE_APP_ID) {
          ctx.addIssue({
            code: 'custom',
            path: ['CASHFREE_APP_ID'],
            message: 'CASHFREE_APP_ID is required in production when PAYMENT_PROVIDER=CASHFREE.',
          });
        }
        if (!data.CASHFREE_SECRET_KEY) {
          ctx.addIssue({
            code: 'custom',
            path: ['CASHFREE_SECRET_KEY'],
            message: 'CASHFREE_SECRET_KEY is required in production when PAYMENT_PROVIDER=CASHFREE.',
          });
        }
        if (!data.CASHFREE_WEBHOOK_SECRET) {
          ctx.addIssue({
            code: 'custom',
            path: ['CASHFREE_WEBHOOK_SECRET'],
            message:
              'CASHFREE_WEBHOOK_SECRET is required in production when PAYMENT_PROVIDER=CASHFREE.',
          });
        }
      }

      if (data.AUTH_EXPOSE_DEV_OTP) {
        ctx.addIssue({
          code: 'custom',
          path: ['AUTH_EXPOSE_DEV_OTP'],
          message: 'AUTH_EXPOSE_DEV_OTP must be false in production.',
        });
      }

      if (data.EMAIL_PROVIDER === 'MOCK') {
        ctx.addIssue({
          code: 'custom',
          path: ['EMAIL_PROVIDER'],
          message: 'MOCK EMAIL_PROVIDER cannot be used in production.',
        });
      }

      if (data.SMS_PROVIDER === 'MOCK') {
        ctx.addIssue({
          code: 'custom',
          path: ['SMS_PROVIDER'],
          message: 'MOCK SMS_PROVIDER cannot be used in production.',
        });
      }

      if (data.WHATSAPP_PROVIDER === 'MOCK') {
        ctx.addIssue({
          code: 'custom',
          path: ['WHATSAPP_PROVIDER'],
          message: 'MOCK WHATSAPP_PROVIDER cannot be used in production.',
        });
      }

      if (data.AUTH_COOKIE_SAME_SITE === 'none' && data.AUTH_COOKIE_SECURE === false) {
        ctx.addIssue({
          code: 'custom',
          path: ['AUTH_COOKIE_SECURE'],
          message: 'AUTH_COOKIE_SECURE must be true when AUTH_COOKIE_SAME_SITE is none.',
        });
      }
    }

    if ((data.NODE_ENV === 'production' || data.NODE_ENV === 'staging') && !data.DATABASE_URL) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required in staging and production environments.',
      });
    }
  });

export type ValidatedEnv = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): ValidatedEnv {
  const parsed = envSchema.safeParse(config);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  return parsed.data;
}
