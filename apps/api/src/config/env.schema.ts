import { z } from 'zod';

export const NODE_ENVIRONMENTS = ['development', 'test', 'staging', 'production'] as const;
export type NodeEnvironment = (typeof NODE_ENVIRONMENTS)[number];

export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const PAYMENT_PROVIDERS = ['RAZORPAY', 'CASHFREE', 'MOCK'] as const;
export type EnvPaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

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
    PAYMENT_PROVIDER: z.enum(PAYMENT_PROVIDERS).optional(),
    MOCK_PAYMENT_DEFAULT_OUTCOME: z.enum(MOCK_GATEWAY_OUTCOMES).default('CREATED'),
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
