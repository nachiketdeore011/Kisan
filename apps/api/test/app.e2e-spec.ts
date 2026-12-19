import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { DatabaseHealthRepository } from '../src/database/database-health.repository';

describe('API Foundation (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SWAGGER_ENABLED = 'true';
    process.env.CORS_ORIGINS = 'http://localhost:3000';
    delete process.env.DATABASE_URL;

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health returns safe status payload and correlation id header', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/health')
      .set('x-request-id', 'req-health-check-1')
      .expect(200);

    expect(response.headers['x-request-id']).toBe('req-health-check-1');
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.body).toEqual({
      status: 'ok',
      version: '0.1.0',
      environment: 'test',
      timestamp: expect.any(String),
    });
  });

  it('GET /api/v1/health/readiness returns 503 safely when database is not configured/available', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/health/readiness').expect(503);

    expect(response.body).toEqual({
      status: 'unavailable',
      version: '0.1.0',
      environment: 'test',
      timestamp: expect.any(String),
      checks: {
        database: {
          status: 'down',
        },
      },
    });
  });

  it('GET /api/v1/health/readiness returns 200 when database check passes', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DatabaseHealthRepository)
      .useValue({ isDatabaseReady: async () => true })
      .compile();

    const readyApp = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(readyApp);
    await readyApp.init();

    try {
      const response = await request(readyApp.getHttpServer())
        .get('/api/v1/health/readiness')
        .expect(200);

      expect(response.body).toEqual({
        status: 'ok',
        version: '0.1.0',
        environment: 'test',
        timestamp: expect.any(String),
        checks: {
          database: {
            status: 'up',
          },
        },
      });
    } finally {
      await readyApp.close();
    }
  });

  it('returns consistent error format for unknown routes', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/nonexistent')
      .set('x-request-id', 'req-404-check')
      .expect(404);

    expect(response.body).toEqual({
      statusCode: 404,
      errorCode: 'NOT_FOUND',
      message: expect.any(String),
      requestId: 'req-404-check',
      timestamp: expect.any(String),
    });
  });

  it('exposes OpenAPI JSON document when swagger is enabled in non-production', async () => {
    const response = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);

    expect(response.body.openapi).toBeDefined();
    expect(response.body.info.title).toBe('Natural Foods Commerce API');
    expect(response.body.paths['/api/v1/health']).toBeDefined();
    expect(response.body.paths['/api/v1/health/readiness']).toBeDefined();
    expect(response.body.components?.securitySchemes?.bearer).toBeDefined();
  });

  it('does not expose Swagger in production mode', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevOrigins = process.env.CORS_ORIGINS;
    const prevSwagger = process.env.SWAGGER_ENABLED;
    const prevDbUrl = process.env.DATABASE_URL;
    const prevPaymentProvider = process.env.PAYMENT_PROVIDER;
    const prevEmailProvider = process.env.EMAIL_PROVIDER;
    const prevSmsProvider = process.env.SMS_PROVIDER;
    const prevWhatsappProvider = process.env.WHATSAPP_PROVIDER;

    process.env.NODE_ENV = 'production';
    process.env.CORS_ORIGINS = 'https://store.example.com';
    process.env.SWAGGER_ENABLED = 'true';
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/kisan';
    process.env.PAYMENT_PROVIDER = 'RAZORPAY';
    process.env.RAZORPAY_KEY_ID = 'test_key_id';
    process.env.RAZORPAY_KEY_SECRET = 'test_key_secret';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret';
    process.env.EMAIL_PROVIDER = 'UNCONFIGURED';
    process.env.SMS_PROVIDER = 'UNCONFIGURED';
    process.env.WHATSAPP_PROVIDER = 'UNCONFIGURED';

    try {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();

      const prodApp = moduleRef.createNestApplication<NestExpressApplication>({
        bodyParser: false,
      });
      configureApp(prodApp);
      await prodApp.init();

      await request(prodApp.getHttpServer()).get('/api/v1/docs-json').expect(404);
      await prodApp.close();
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.CORS_ORIGINS = prevOrigins;
      process.env.SWAGGER_ENABLED = prevSwagger;
      if (prevDbUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = prevDbUrl;
      }
      if (prevPaymentProvider === undefined) {
        delete process.env.PAYMENT_PROVIDER;
      } else {
        process.env.PAYMENT_PROVIDER = prevPaymentProvider;
      }
      if (prevEmailProvider === undefined) {
        delete process.env.EMAIL_PROVIDER;
      } else {
        process.env.EMAIL_PROVIDER = prevEmailProvider;
      }
      if (prevSmsProvider === undefined) {
        delete process.env.SMS_PROVIDER;
      } else {
        process.env.SMS_PROVIDER = prevSmsProvider;
      }
      if (prevWhatsappProvider === undefined) {
        delete process.env.WHATSAPP_PROVIDER;
      } else {
        process.env.WHATSAPP_PROVIDER = prevWhatsappProvider;
      }
    }
  });
});
