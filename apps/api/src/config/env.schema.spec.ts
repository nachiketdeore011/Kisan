import { validateEnv } from './env.schema';

describe('validateEnv', () => {
  it('applies safe defaults in development', () => {
    const result = validateEnv({ NODE_ENV: 'development' });

    expect(result.NODE_ENV).toBe('development');
    expect(result.API_PORT).toBe(4000);
    expect(result.REQUEST_BODY_LIMIT).toBe('1mb');
    expect(result.LOG_LEVEL).toBe('info');
  });

  it('rejects invalid DATABASE_URL format', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        DATABASE_URL: 'mysql://localhost:3306/kisan',
      }),
    ).toThrow(/DATABASE_URL must be a valid PostgreSQL connection string/);
  });

  it('rejects wildcard CORS origin in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ORIGINS: '*',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/kisan',
      }),
    ).toThrow(/Wildcard \(\*\) CORS origin is not permitted in production/);
  });

  it('rejects missing DATABASE_URL in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://store.example.com',
      }),
    ).toThrow(/DATABASE_URL is required in staging and production environments/);
  });

  it('rejects missing PAYMENT_PROVIDER or MOCK provider in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://store.example.com',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/kisan',
      }),
    ).toThrow(/MOCK payment provider cannot be used in production/);

    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://store.example.com',
        DATABASE_URL: 'postgresql://user:pass@localhost:5432/kisan',
        PAYMENT_PROVIDER: 'MOCK',
      }),
    ).toThrow(/MOCK payment provider cannot be used in production/);
  });

  it('rejects unknown PAYMENT_PROVIDER values', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        PAYMENT_PROVIDER: 'UNKNOWN_GATEWAY',
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it('accepts explicit CORS_ORIGINS, DATABASE_URL, and non-mock PAYMENT_PROVIDER in production', () => {
    const result = validateEnv({
      NODE_ENV: 'production',
      PORT: '8080',
      CORS_ORIGINS: 'https://store.example.com',
      DATABASE_URL: 'postgresql://user:pass@localhost:5432/kisan',
      PAYMENT_PROVIDER: 'RAZORPAY',
      RAZORPAY_KEY_ID: 'test_key_id',
      RAZORPAY_KEY_SECRET: 'test_key_secret',
      RAZORPAY_WEBHOOK_SECRET: 'test_webhook_secret',
    });

    expect(result.NODE_ENV).toBe('production');
    expect(result.PORT).toBe(8080);
    expect(result.PAYMENT_PROVIDER).toBe('RAZORPAY');
  });
});
