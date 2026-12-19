import { createHmac, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PAYMENT_WEBHOOK_QUEUE_NAME, type PaymentWebhookJobData } from '@kisan/contracts';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { signActorTokenForTesting } from '../src/common/auth/hmac-actor-token.verifier';
import { PrismaService } from '../src/database/prisma.service';
import {
  FulfilmentType,
  OrderFulfilmentStatus,
  OrderStatus,
  OrderType,
  PaymentAttemptStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  PaymentWebhookEventStatus,
  RoleCode,
  UserType,
} from '../src/generated/prisma/client';
import { PaymentWebhookProcessorService } from '../src/modules/payments/webhooks/payment-webhook-processor.service';
import { PaymentWebhookRegistry } from '../src/modules/payments/webhooks/payment-webhook.registry';

describe('Task 11 Secure Payment Webhook Processing System (e2e + PostgreSQL + BullMQ)', () => {
  const TEST_TOKEN_SECRET = 'dev-test-hmac-secret-minimum-32-characters-long';
  const TEST_WEBHOOK_SECRET = 'mock-webhook-e2e-secret-at-least-32-characters';
  const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let processor: PaymentWebhookProcessorService;
  let worker: Worker<PaymentWebhookJobData>;
  let workerRedis: Redis;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdRoleIds: string[] = [];
  const createdPermissionIds: string[] = [];
  const createdWebhookIds: string[] = [];

  let customerToken = '';
  let plainStaffToken = '';
  let webhookReaderToken = '';
  let webhookOperatorToken = '';
  let customerId = '';

  let successOrderId = '';
  let failOrderId = '';
  let expireOrderId = '';
  let mismatchOrderId = '';

  function buildSignedHeaders(rawBody: string, timestampSeconds = Math.floor(Date.now() / 1000)) {
    const sig = createHmac('sha256', TEST_WEBHOOK_SECRET)
      .update(`${timestampSeconds}.${rawBody}`, 'utf8')
      .digest('hex');
    return {
      ts: String(timestampSeconds),
      sig: `sha256=${sig}`,
    };
  }

  async function waitForWebhookStatus(
    eventId: string,
    expectedStatuses: PaymentWebhookEventStatus[],
    timeoutMs = 7000,
  ) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const row = await prisma.paymentWebhookEvent.findUnique({ where: { id: eventId } });
      if (row && expectedStatuses.includes(row.processingStatus)) {
        return row;
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    const last = await prisma.paymentWebhookEvent.findUnique({ where: { id: eventId } });
    throw new Error(
      `Timed out waiting for webhook ${eventId} in [${expectedStatuses.join(', ')}]; got ${last?.processingStatus}`,
    );
  }

  async function createPaymentAndAttempt(orderId: string, idemKey: string) {
    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        orderId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/payments/${payRes.body.id}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(201);

    const payment = await prisma.payment.findUniqueOrThrow({
      where: { id: payRes.body.id },
      include: { attempts: true },
    });
    return { payment, attempt: payment.attempts[0]! };
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SWAGGER_ENABLED = 'true';
    process.env.CORS_ORIGINS = 'http://localhost:3000';
    process.env.AUTH_TOKEN_SECRET = TEST_TOKEN_SECRET;
    process.env.PAYMENT_PROVIDER = 'MOCK';
    process.env.MOCK_PAYMENT_DEFAULT_OUTCOME = 'CREATED';
    process.env.PAYMENT_MOCK_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET;
    process.env.PAYMENT_MOCK_WEBHOOK_TOLERANCE_SECONDS = '300';
    process.env.PAYMENT_WEBHOOK_BODY_LIMIT_BYTES = String(256 * 1024);
    process.env.REDIS_URL = REDIS_URL;
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ??
      'postgresql://kisan:kisan_dev_password@localhost:5432/kisan_dev?schema=public';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app);
    await app.init();

    prisma = moduleRef.get(PrismaService);
    processor = moduleRef.get(PaymentWebhookProcessorService);

    workerRedis = new Redis(REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
    worker = new Worker<PaymentWebhookJobData>(
      PAYMENT_WEBHOOK_QUEUE_NAME,
      async (job) => {
        await processor.processEventById(job.data.eventId, job.data.correlationId);
      },
      { connection: workerRedis, concurrency: 2 },
    );
    await worker.waitUntilReady();

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    const custUser = await prisma.user.create({
      data: {
        mobileNumber: `+919330${suffix}1`,
        userType: UserType.CUSTOMER,
        customerProfile: { create: { fullName: '[DEV-TEST] Webhook Customer' } },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(custUser.id);
    customerId = custUser.customerProfile!.id;
    customerToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: custUser.id, exp },
      TEST_TOKEN_SECRET,
    );

    const readPerm = await prisma.permission.upsert({
      where: { identifier: 'payments.webhooks.read' },
      update: {},
      create: {
        identifier: 'payments.webhooks.read',
        description: 'Read Payment Webhooks',
        resource: 'payment_webhooks',
        action: 'read',
        isFinancial: true,
        isAdminOnly: true,
      },
    });
    const retryPerm = await prisma.permission.upsert({
      where: { identifier: 'payments.webhooks.retry' },
      update: {},
      create: {
        identifier: 'payments.webhooks.retry',
        description: 'Retry Payment Webhooks',
        resource: 'payment_webhooks',
        action: 'retry',
        isFinancial: true,
        isAdminOnly: true,
      },
    });
    createdPermissionIds.push(readPerm.id, retryPerm.id);

    const supportRole = await prisma.role.upsert({
      where: { code: RoleCode.CUSTOMER_SUPPORT },
      update: {},
      create: { code: RoleCode.CUSTOMER_SUPPORT, name: 'Customer Support' },
    });
    const readerRole = await prisma.role.upsert({
      where: { code: RoleCode.READ_ONLY_ANALYST },
      update: {},
      create: { code: RoleCode.READ_ONLY_ANALYST, name: 'Read Only Analyst' },
    });
    const opsRole = await prisma.role.upsert({
      where: { code: RoleCode.OPERATIONS_MANAGER },
      update: {},
      create: { code: RoleCode.OPERATIONS_MANAGER, name: 'Operations Manager' },
    });
    createdRoleIds.push(supportRole.id, readerRole.id, opsRole.id);

    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: readerRole.id, permissionId: readPerm.id } },
      update: {},
      create: { roleId: readerRole.id, permissionId: readPerm.id },
    });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: opsRole.id, permissionId: readPerm.id } },
      update: {},
      create: { roleId: opsRole.id, permissionId: readPerm.id },
    });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: opsRole.id, permissionId: retryPerm.id } },
      update: {},
      create: { roleId: opsRole.id, permissionId: retryPerm.id },
    });

    const plainStaff = await prisma.user.create({
      data: {
        mobileNumber: `+919330${suffix}2`,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Plain Staff',
            employeeRef: `EMP-WH1-${suffix}`,
            department: 'Support',
          },
        },
        userRoles: { create: { roleId: supportRole.id } },
      },
    });
    const readerStaff = await prisma.user.create({
      data: {
        mobileNumber: `+919330${suffix}3`,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Webhook Reader',
            employeeRef: `EMP-WH2-${suffix}`,
            department: 'Analytics',
          },
        },
        userRoles: { create: { roleId: readerRole.id } },
      },
    });
    const opsStaff = await prisma.user.create({
      data: {
        mobileNumber: `+919330${suffix}4`,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Webhook Operator',
            employeeRef: `EMP-WH3-${suffix}`,
            department: 'Operations',
          },
        },
        userRoles: { create: { roleId: opsRole.id } },
      },
    });
    createdUserIds.push(plainStaff.id, readerStaff.id, opsStaff.id);

    plainStaffToken = signActorTokenForTesting(
      { kind: 'STAFF', sub: plainStaff.id, exp },
      TEST_TOKEN_SECRET,
    );
    webhookReaderToken = signActorTokenForTesting(
      { kind: 'STAFF', sub: readerStaff.id, exp },
      TEST_TOKEN_SECRET,
    );
    webhookOperatorToken = signActorTokenForTesting(
      { kind: 'STAFF', sub: opsStaff.id, exp },
      TEST_TOKEN_SECRET,
    );

    const makeOrder = async (code: string, paise: number, withFulfilment = false) => {
      const order = await prisma.customerOrder.create({
        data: {
          orderNumber: `ORD-WH-${code}-${suffix}`,
          customerId,
          orderType: OrderType.DAILY,
          orderStatus: OrderStatus.PENDING_PAYMENT,
          currency: 'INR',
          productSubtotalPaise: paise,
          totalPayablePaise: paise,
        },
      });
      if (withFulfilment) {
        await prisma.orderFulfilment.create({
          data: {
            orderId: order.id,
            fulfilmentType: FulfilmentType.HOME_DELIVERY,
            fulfilmentStatus: OrderFulfilmentStatus.PENDING,
          },
        });
      }
      createdOrderIds.push(order.id);
      return order.id;
    };

    successOrderId = await makeOrder('SUC', 120000, true);
    failOrderId = await makeOrder('FAIL', 45000);
    expireOrderId = await makeOrder('EXP', 65000);
    mismatchOrderId = await makeOrder('MIS', 82000);
  });

  afterAll(async () => {
    if (worker) {
      await worker.close().catch(() => undefined);
    }
    if (workerRedis) {
      workerRedis.disconnect();
    }
    if (createdWebhookIds.length > 0) {
      await prisma.paymentWebhookEvent.deleteMany({
        where: { id: { in: createdWebhookIds } },
      });
    }
    if (createdOrderIds.length > 0) {
      const payments = await prisma.payment.findMany({
        where: { orderId: { in: createdOrderIds } },
        select: { id: true },
      });
      const paymentIds = payments.map((p) => p.id);
      if (paymentIds.length > 0) {
        await prisma.paymentWebhookEvent.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await prisma.paymentStatusHistory.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await prisma.paymentAttempt.deleteMany({ where: { paymentId: { in: paymentIds } } });
        await prisma.payment.deleteMany({ where: { id: { in: paymentIds } } });
      }
      await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.orderFulfilment.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.notification.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.customerOrder.deleteMany({ where: { id: { in: createdOrderIds } } });
    }
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.staffProfile.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.customerProfile.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app.close();
  });

  it('enforces exact webhook HTTP contracts: raw signature, 401/400/404/413/415, unsupported events, and production lock', async () => {
    // 415 Unsupported Content-Type
    const res415 = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'text/plain')
      .send('hello')
      .expect(415);
    expect(res415.body).toEqual({
      statusCode: 415,
      code: 'WEBHOOK_CONTENT_TYPE_UNSUPPORTED',
      message: 'Unsupported webhook content type',
    });

    // 413 Payload Too Large (> 256kb)
    const oversized = JSON.stringify({ pad: 'x'.repeat(270 * 1024) });
    const res413 = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'application/json')
      .send(oversized)
      .expect(413);
    expect(res413.body).toEqual({
      statusCode: 413,
      code: 'WEBHOOK_PAYLOAD_TOO_LARGE',
      message: 'Webhook payload exceeds the permitted size',
    });

    // 404 Unknown / unregistered provider
    const res404 = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/unknown_provider')
      .set('Content-Type', 'application/json')
      .send('{}')
      .expect(404);
    expect(res404.body).toEqual({
      statusCode: 404,
      code: 'WEBHOOK_PROVIDER_NOT_FOUND',
      message: 'Webhook provider not found',
    });

    // 401 Invalid signature (no Bearer auth required; wrong signature rejected cleanly)
    const sampleBody = '{"id":"evt_bad_sig","type":"payment.pending"}';
    const res401 = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'application/json')
      .set('X-Mock-Webhook-Timestamp', String(Math.floor(Date.now() / 1000)))
      .set('X-Mock-Webhook-Signature', `sha256=${'0'.repeat(64)}`)
      .send(sampleBody)
      .expect(401);
    expect(res401.body).toEqual({
      statusCode: 401,
      code: 'WEBHOOK_SIGNATURE_INVALID',
      message: 'Webhook signature verification failed',
    });

    // 400 Malformed JSON payload (even with valid HMAC over malformed text)
    const malformedRaw = '{not-valid-json';
    const malformedSig = buildSignedHeaders(malformedRaw);
    const res400 = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'application/json')
      .set('X-Mock-Webhook-Timestamp', malformedSig.ts)
      .set('X-Mock-Webhook-Signature', malformedSig.sig)
      .send(malformedRaw)
      .expect(400);
    expect(res400.body).toEqual({
      statusCode: 400,
      code: 'WEBHOOK_PAYLOAD_INVALID',
      message: 'Webhook payload is invalid',
    });

    // Verified unsupported event type is safely persisted as REJECTED and acknowledged
    const unsupportedEvtId = `evt_mock_unsupported_${Date.now()}`;
    const unsupportedRaw = `{\n  "id": "${unsupportedEvtId}",\n  "type": "payout.settled",\n  "createdAt": "2026-12-16T10:30:00.000Z",\n  "data": { "payoutId": "po_1" }\n}`;
    const unsupportedSig = buildSignedHeaders(unsupportedRaw);
    const resUnsupported = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'application/json')
      .set('X-Mock-Webhook-Timestamp', unsupportedSig.ts)
      .set('X-Mock-Webhook-Signature', unsupportedSig.sig)
      .send(unsupportedRaw)
      .expect(202);
    expect(resUnsupported.body).toEqual({
      received: true,
      duplicate: false,
      eventId: expect.any(String),
      status: PaymentWebhookEventStatus.REJECTED,
    });
    createdWebhookIds.push(resUnsupported.body.eventId as string);

    // Production check: AppModule compiled with NODE_ENV=production rejects mock webhook provider
    const prevEnv = process.env.NODE_ENV;
    const prevProvider = process.env.PAYMENT_PROVIDER;
    const prevOrigins = process.env.CORS_ORIGINS;
    process.env.NODE_ENV = 'production';
    process.env.PAYMENT_PROVIDER = 'RAZORPAY';
    process.env.CORS_ORIGINS = 'https://store.example.com';
    try {
      const prodModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
      const prodRegistry = prodModule.get(PaymentWebhookRegistry);
      expect(() => prodRegistry.getEnabledAdapter('mock')).toThrow(/Webhook provider not found/);
      await prodModule.close();
    } finally {
      process.env.NODE_ENV = prevEnv;
      process.env.PAYMENT_PROVIDER = prevProvider;
      process.env.CORS_ORIGINS = prevOrigins;
    }

    // Swagger documents webhook routes
    const swaggerRes = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);
    expect(swaggerRes.body.paths['/api/v1/webhooks/payments/{provider}']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/admin/payment-webhook-events/{eventId}']).toBeDefined();
    expect(
      swaggerRes.body.paths['/api/v1/admin/payment-webhook-events/{eventId}/retry'],
    ).toBeDefined();
  });

  it('verifies, deduplicates concurrently, processes via BullMQ worker, and reconciles success + order confirmation', async () => {
    const { payment, attempt } = await createPaymentAndAttempt(
      successOrderId,
      `wh-suc-${Date.now()}`,
    );

    // Exact raw formatting with multiline indentation proves raw body preservation
    const evtId = `evt_mock_suc_${Date.now()}`;
    const rawBody = `{
  "id": "${evtId}",
  "type": "payment.succeeded",
  "createdAt": "2026-12-16T10:30:00.000Z",
  "data": {
    "providerOrderId": "${attempt.providerOrderRef}",
    "providerPaymentId": "${attempt.providerPaymentRef}",
    "amountPaise": 120000,
    "currency": "INR",
    "status": "SUCCESS"
  }
}`;
    const { ts, sig } = buildSignedHeaders(rawBody);

    // Send concurrent duplicates simultaneously
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/webhooks/payments/mock')
        .set('Content-Type', 'application/json')
        .set('X-Mock-Webhook-Timestamp', ts)
        .set('X-Mock-Webhook-Signature', sig)
        .send(rawBody),
      request(app.getHttpServer())
        .post('/api/v1/webhooks/payments/mock')
        .set('Content-Type', 'application/json')
        .set('X-Mock-Webhook-Timestamp', ts)
        .set('X-Mock-Webhook-Signature', sig)
        .send(rawBody),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 202]);
    expect(r1.body.eventId).toBe(r2.body.eventId);
    const eventId = r1.body.eventId as string;
    createdWebhookIds.push(eventId);

    const processedRow = await waitForWebhookStatus(eventId, [PaymentWebhookEventStatus.PROCESSED]);
    expect(processedRow.paymentId).toBe(payment.id);
    expect(processedRow.paymentAttemptId).toBe(attempt.id);

    // Duplicate delivery after completion returns 200 with status PROCESSED
    const dupAfterRes = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'application/json')
      .set('X-Mock-Webhook-Timestamp', ts)
      .set('X-Mock-Webhook-Signature', sig)
      .send(rawBody)
      .expect(200);
    expect(dupAfterRes.body).toEqual({
      received: true,
      duplicate: true,
      eventId,
      status: PaymentWebhookEventStatus.PROCESSED,
    });

    // Verify Payment CAPTURED, Order CONFIRMED, and OrderFulfilment untouched
    const updatedPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
      include: { attempts: true, statusHistory: true },
    });
    expect(updatedPayment.status).toBe(PaymentStatus.CAPTURED);
    expect(updatedPayment.capturedAmountPaise).toBe(120000);
    expect(updatedPayment.attempts[0]?.attemptStatus).toBe(PaymentAttemptStatus.CAPTURED);
    expect(updatedPayment.statusHistory.some((h) => h.newStatus === PaymentStatus.CAPTURED)).toBe(
      true,
    );

    const order = await prisma.customerOrder.findUniqueOrThrow({
      where: { id: successOrderId },
      include: { fulfilment: true, statusHistory: true },
    });
    expect(order.orderStatus).toBe(OrderStatus.CONFIRMED);
    expect(order.fulfilment?.fulfilmentStatus).toBe(OrderFulfilmentStatus.PENDING);
    expect(order.statusHistory.filter((h) => h.newStatus === OrderStatus.CONFIRMED)).toHaveLength(
      1,
    );
  });

  it('reconciles failed, expired, and amount-mismatch webhook events without cancelling orders', async () => {
    // 1. Failed payment event
    const failCtx = await createPaymentAndAttempt(failOrderId, `wh-fail-${Date.now()}`);
    const failRaw = JSON.stringify({
      id: `evt_mock_fail_${Date.now()}`,
      type: 'payment.failed',
      createdAt: '2026-12-16T10:31:00.000Z',
      data: {
        providerOrderId: failCtx.attempt.providerOrderRef,
        providerPaymentId: failCtx.attempt.providerPaymentRef,
        amountPaise: 45000,
        currency: 'INR',
        status: 'FAILED',
      },
    });
    const failSig = buildSignedHeaders(failRaw);
    const failAck = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'application/json')
      .set('X-Mock-Webhook-Timestamp', failSig.ts)
      .set('X-Mock-Webhook-Signature', failSig.sig)
      .send(failRaw)
      .expect(202);
    createdWebhookIds.push(failAck.body.eventId as string);
    await waitForWebhookStatus(failAck.body.eventId as string, [
      PaymentWebhookEventStatus.PROCESSED,
    ]);

    const failedPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: failCtx.payment.id },
    });
    expect(failedPayment.status).toBe(PaymentStatus.FAILED);
    const uncancelledOrder = await prisma.customerOrder.findUniqueOrThrow({
      where: { id: failOrderId },
    });
    expect(uncancelledOrder.orderStatus).toBe(OrderStatus.PENDING_PAYMENT);

    // 2. Expired payment event
    const expCtx = await createPaymentAndAttempt(expireOrderId, `wh-exp-${Date.now()}`);
    const expRaw = JSON.stringify({
      id: `evt_mock_exp_${Date.now()}`,
      type: 'payment.expired',
      createdAt: '2026-12-16T10:32:00.000Z',
      data: {
        providerOrderId: expCtx.attempt.providerOrderRef,
        providerPaymentId: expCtx.attempt.providerPaymentRef,
        amountPaise: 65000,
        currency: 'INR',
        status: 'EXPIRED',
      },
    });
    const expSig = buildSignedHeaders(expRaw);
    const expAck = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'application/json')
      .set('X-Mock-Webhook-Timestamp', expSig.ts)
      .set('X-Mock-Webhook-Signature', expSig.sig)
      .send(expRaw)
      .expect(202);
    createdWebhookIds.push(expAck.body.eventId as string);
    await waitForWebhookStatus(expAck.body.eventId as string, [
      PaymentWebhookEventStatus.PROCESSED,
    ]);

    const expiredPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: expCtx.payment.id },
    });
    expect(expiredPayment.status).toBe(PaymentStatus.EXPIRED);

    // 3. Amount mismatch event fails reconciliation cleanly without modifying payment/order
    const misCtx = await createPaymentAndAttempt(mismatchOrderId, `wh-mis-${Date.now()}`);
    const misRaw = JSON.stringify({
      id: `evt_mock_mis_${Date.now()}`,
      type: 'payment.succeeded',
      createdAt: '2026-12-16T10:33:00.000Z',
      data: {
        providerOrderId: misCtx.attempt.providerOrderRef,
        providerPaymentId: misCtx.attempt.providerPaymentRef,
        amountPaise: 1000,
        currency: 'INR',
        status: 'SUCCESS',
      },
    });
    const misSig = buildSignedHeaders(misRaw);
    const misAck = await request(app.getHttpServer())
      .post('/api/v1/webhooks/payments/mock')
      .set('Content-Type', 'application/json')
      .set('X-Mock-Webhook-Timestamp', misSig.ts)
      .set('X-Mock-Webhook-Signature', misSig.sig)
      .send(misRaw)
      .expect(202);
    createdWebhookIds.push(misAck.body.eventId as string);
    const failedEvent = await waitForWebhookStatus(misAck.body.eventId as string, [
      PaymentWebhookEventStatus.FAILED,
    ]);
    expect(failedEvent.errorCode).toBe('WEBHOOK_AMOUNT_MISMATCH');

    const untouchedPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: misCtx.payment.id },
    });
    expect(untouchedPayment.status).toBe(PaymentStatus.PENDING);
  });

  it('enforces admin inspection/retry contracts & recovers events persisted when Redis queue is unavailable', async () => {
    // Prepare a real failed retryable verified event and an already processed event
    const processedRow = await prisma.paymentWebhookEvent.findFirstOrThrow({
      where: {
        id: { in: createdWebhookIds },
        processingStatus: PaymentWebhookEventStatus.PROCESSED,
      },
    });

    // GET unauthorized checks: unauth -> 401; customer / plain staff -> 404
    await request(app.getHttpServer())
      .get(`/api/v1/admin/payment-webhook-events/${processedRow.id}`)
      .expect(401);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/payment-webhook-events/${processedRow.id}`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/payment-webhook-events/${processedRow.id}`)
      .set('Authorization', `Bearer ${plainStaffToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/api/v1/admin/payment-webhook-events/${randomUUID()}`)
      .set('Authorization', `Bearer ${webhookReaderToken}`)
      .expect(404);

    // Permitted staff reads sanitized inspection contract
    const inspectRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/payment-webhook-events/${processedRow.id}`)
      .set('Authorization', `Bearer ${webhookReaderToken}`)
      .expect(200);
    expect(inspectRes.body).toEqual({
      eventId: processedRow.id,
      provider: 'mock',
      providerEventId: processedRow.providerEventId,
      eventType: processedRow.eventType,
      status: PaymentWebhookEventStatus.PROCESSED,
      retryCount: 0,
      receivedAt: processedRow.receivedAt.toISOString(),
      processedAt: processedRow.processedAt?.toISOString() ?? null,
      errorCode: null,
    });
    expect(inspectRes.body.sanitizedEventData).toBeUndefined();
    expect(inspectRes.body.payloadHash).toBeUndefined();

    // Retry unauthorized -> 403; short reason -> 400; already PROCESSED -> 409
    await request(app.getHttpServer())
      .post(`/api/v1/admin/payment-webhook-events/${processedRow.id}/retry`)
      .set('Authorization', `Bearer ${webhookReaderToken}`)
      .send({ reason: 'Should fail lack of retry permission' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/payment-webhook-events/${processedRow.id}/retry`)
      .set('Authorization', `Bearer ${webhookOperatorToken}`)
      .send({ reason: 'too short' })
      .expect(400);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/payment-webhook-events/${processedRow.id}/retry`)
      .set('Authorization', `Bearer ${webhookOperatorToken}`)
      .send({ reason: 'Processed event must not allow manual retry' })
      .expect(409);

    // Create a transient FAILED verified event targeting mismatchOrder (fix amount first via new order)
    const retryOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-WH-RETRY-${Date.now()}`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 55000,
        totalPayablePaise: 55000,
      },
    });
    createdOrderIds.push(retryOrder.id);
    const retryCtx = await createPaymentAndAttempt(retryOrder.id, `wh-retry-${Date.now()}`);

    const failedEvent = await prisma.paymentWebhookEvent.create({
      data: {
        provider: PaymentProvider.MOCK,
        providerEventId: `evt_mock_manual_retry_${Date.now()}`,
        eventType: 'payment.succeeded',
        processingStatus: PaymentWebhookEventStatus.FAILED,
        payloadHash: 'b'.repeat(64),
        verifiedAt: new Date(),
        retryCount: 1,
        maxRetries: 5,
        errorCode: 'WEBHOOK_PROCESSING_ERROR',
        safeErrorMessage: 'Transient database connection failure.',
        sanitizedEventData: {
          providerOrderId: retryCtx.attempt.providerOrderRef,
          providerPaymentId: retryCtx.attempt.providerPaymentRef,
          amountPaise: 55000,
          currency: 'INR',
          normalizedStatus: 'SUCCESS',
        },
      },
    });
    createdWebhookIds.push(failedEvent.id);

    const retryRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/payment-webhook-events/${failedEvent.id}/retry`)
      .set('Authorization', `Bearer ${webhookOperatorToken}`)
      .send({ reason: 'Transient processing failure resolved; retrying verified event' })
      .expect(202);

    expect(retryRes.body).toEqual({
      eventId: failedEvent.id,
      status: PaymentWebhookEventStatus.RECEIVED,
      retryQueued: true,
    });

    const retriedDone = await waitForWebhookStatus(failedEvent.id, [
      PaymentWebhookEventStatus.PROCESSED,
    ]);
    expect(retriedDone.lastManualRetryReason).toBe(
      'Transient processing failure resolved; retrying verified event',
    );

    // Durable recovery test when Redis queue is unreachable (port 6399)
    const noQueueOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-WH-NOQ-${Date.now()}`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 39000,
        totalPayablePaise: 39000,
      },
    });
    createdOrderIds.push(noQueueOrder.id);
    const noQueueCtx = await createPaymentAndAttempt(noQueueOrder.id, `wh-noq-${Date.now()}`);

    const prevRedis = process.env.REDIS_URL;
    process.env.REDIS_URL = 'redis://127.0.0.1:6399';
    const modNoRedis = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const appNoRedis = modNoRedis.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureApp(appNoRedis);
    await appNoRedis.init();
    try {
      const noQRaw = JSON.stringify({
        id: `evt_mock_noq_${Date.now()}`,
        type: 'payment.succeeded',
        createdAt: '2026-12-16T10:35:00.000Z',
        data: {
          providerOrderId: noQueueCtx.attempt.providerOrderRef,
          providerPaymentId: noQueueCtx.attempt.providerPaymentRef,
          amountPaise: 39000,
          currency: 'INR',
          status: 'SUCCESS',
        },
      });
      const noQSig = buildSignedHeaders(noQRaw);
      const noQAck = await request(appNoRedis.getHttpServer())
        .post('/api/v1/webhooks/payments/mock')
        .set('Content-Type', 'application/json')
        .set('X-Mock-Webhook-Timestamp', noQSig.ts)
        .set('X-Mock-Webhook-Signature', noQSig.sig)
        .send(noQRaw)
        .expect(202);
      createdWebhookIds.push(noQAck.body.eventId as string);
      expect(noQAck.body.status).toBe(PaymentWebhookEventStatus.RECEIVED);

      // Wait > 1s receivedCutoff and invoke durable outbox recovery inline while Redis is down
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const noRedisProcessor = appNoRedis.get(PaymentWebhookProcessorService);
      const recStats = await noRedisProcessor.recoverDueEvents(25, true);
      expect(recStats.processedInline).toBeGreaterThanOrEqual(1);

      const recovered = await prisma.paymentWebhookEvent.findUniqueOrThrow({
        where: { id: noQAck.body.eventId as string },
      });
      expect(recovered.processingStatus).toBe(PaymentWebhookEventStatus.PROCESSED);
    } finally {
      await appNoRedis.close();
      process.env.REDIS_URL = prevRedis;
    }
  });
});
