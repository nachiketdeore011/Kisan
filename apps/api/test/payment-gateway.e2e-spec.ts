import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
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
  RoleCode,
  UserType,
} from '../src/generated/prisma/client';
import { MockPaymentGatewayProvider } from '../src/modules/payments/gateway/mock-payment-gateway.provider';
import { PaymentGatewayRegistry } from '../src/modules/payments/gateway/payment-gateway.registry';
import { PaymentService } from '../src/modules/payments/payment.service';

describe('Task 10.3 Payment Gateway Abstraction & Mock Provider (e2e + PostgreSQL)', () => {
  const TEST_TOKEN_SECRET = 'dev-test-hmac-secret-minimum-32-characters-long';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let mockGateway: MockPaymentGatewayProvider;
  let paymentService: PaymentService;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdRoleIds: string[] = [];

  let customerToken = '';
  let mainAdminToken = '';
  let customerId = '';
  let orderPendingSuccessId = '';
  let orderErrorRetryId = '';
  let orderDuplicateInitId = '';
  let orderRestartExpiryId = '';
  let orderCancelId = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SWAGGER_ENABLED = 'false';
    process.env.CORS_ORIGINS = 'http://localhost:3000';
    process.env.AUTH_TOKEN_SECRET = TEST_TOKEN_SECRET;
    process.env.PAYMENT_PROVIDER = 'MOCK';
    process.env.MOCK_PAYMENT_DEFAULT_OUTCOME = 'CREATED';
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
    const registry = moduleRef.get(PaymentGatewayRegistry);
    mockGateway = registry.getProvider(PaymentProvider.MOCK) as MockPaymentGatewayProvider;
    paymentService = moduleRef.get(PaymentService);

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    const customerUser = await prisma.user.create({
      data: {
        mobileNumber: `+919220${suffix}1`,
        userType: UserType.CUSTOMER,
        customerProfile: { create: { fullName: '[DEV-TEST] Gateway Customer' } },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(customerUser.id);
    customerId = customerUser.customerProfile!.id;
    customerToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: customerUser.id, exp },
      TEST_TOKEN_SECRET,
    );

    const adminRole = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: { code: RoleCode.MAIN_ADMIN, name: 'Main Admin' },
    });
    if (adminRole.name === 'Main Admin') {
      createdRoleIds.push(adminRole.id);
    }

    const adminUser = await prisma.user.create({
      data: {
        mobileNumber: `+919220${suffix}2`,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Gateway Admin',
            employeeRef: `EMP-GW-${suffix}`,
            department: 'Executive',
          },
        },
        userRoles: { create: { roleId: adminRole.id } },
      },
    });
    createdUserIds.push(adminUser.id);
    mainAdminToken = signActorTokenForTesting(
      { kind: 'STAFF', sub: adminUser.id, exp },
      TEST_TOKEN_SECRET,
    );

    const order1 = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-GW1-${suffix}`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 75000,
        totalPayablePaise: 75000,
      },
    });
    const order2 = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-GW2-${suffix}`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 88000,
        totalPayablePaise: 88000,
      },
    });
    const order3 = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-GW3-${suffix}`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 42000,
        totalPayablePaise: 42000,
      },
    });
    const order4 = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-GW4-${suffix}`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 51000,
        totalPayablePaise: 51000,
      },
    });
    const order5 = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-GW5-${suffix}`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 31000,
        totalPayablePaise: 31000,
      },
    });
    await prisma.orderFulfilment.create({
      data: {
        orderId: order1.id,
        fulfilmentType: FulfilmentType.HOME_DELIVERY,
        fulfilmentStatus: OrderFulfilmentStatus.PENDING,
      },
    });
    createdOrderIds.push(order1.id, order2.id, order3.id, order4.id, order5.id);
    orderPendingSuccessId = order1.id;
    orderErrorRetryId = order2.id;
    orderDuplicateInitId = order3.id;
    orderRestartExpiryId = order4.id;
    orderCancelId = order5.id;
  });

  afterEach(() => {
    mockGateway.clearFixtureBehaviors();
    mockGateway.setDefaultOutcome('CREATED');
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      const payments = await prisma.payment.findMany({
        where: { orderId: { in: createdOrderIds } },
        select: { id: true },
      });
      const paymentIds = payments.map((p) => p.id);
      if (paymentIds.length > 0) {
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
    if (createdRoleIds.length > 0) {
      await prisma.role
        .deleteMany({ where: { id: { in: createdRoleIds } } })
        .catch(() => undefined);
    }
    await app.close();
  });

  it('defaults configured provider when omitted, persists provider refs, and never marks order paid on SUCCESS initiation', async () => {
    const idemKey = `gw-success-init-${Date.now()}`;
    mockGateway.setFixtureBehavior(idemKey, { outcome: 'SUCCESS' });

    const createPayRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        orderId: orderPendingSuccessId,
        paymentMethod: PaymentMethod.UPI,
      })
      .expect(201);

    expect(createPayRes.body.provider).toBe(PaymentProvider.MOCK);
    const paymentId = createPayRes.body.id as string;
    const paymentRef = createPayRes.body.paymentReference as string;

    const attemptRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(201);

    expect(attemptRes.body.attemptStatus).toBe(PaymentAttemptStatus.PENDING);

    // Privileged admin view confirms persisted provider references
    const adminRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(200);

    expect(adminRes.body.status).toBe(PaymentStatus.PENDING);
    expect(adminRes.body.capturedAmountPaise).toBe(0);
    expect(adminRes.body.gatewayOrderRef).toBe(`mock_ord_${paymentRef}_a1`);
    expect(adminRes.body.attempts[0].providerOrderRef).toBe(`mock_ord_${paymentRef}_a1`);
    expect(adminRes.body.attempts[0].providerPaymentRef).toBe(`mock_txn_${paymentRef}_a1`);

    // Order itself must remain PENDING_PAYMENT until authoritative verification in a later task
    const orderInDb = await prisma.customerOrder.findUniqueOrThrow({
      where: { id: orderPendingSuccessId },
    });
    expect(orderInDb.orderStatus).toBe(OrderStatus.PENDING_PAYMENT);
  });

  it('handles provider failure, expiry, timeout, mismatch, and raw crash safely while allowing retry', async () => {
    const idemKey = `gw-retry-flow-${Date.now()}`;

    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        orderId: orderErrorRetryId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.NET_BANKING,
      })
      .expect(201);
    const paymentId = payRes.body.id as string;

    // Attempt 1: simulated FAILED outcome
    mockGateway.setFixtureBehavior(idemKey, {
      outcome: 'FAILED',
      failureCode: 'BANK_DOWN',
      failureMessage: 'Issuing bank is temporarily unreachable.',
    });
    const failRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(502);
    expect(failRes.body.errorCode).toBe('PAYMENT_GATEWAY_INITIATION_FAILED');
    expect(failRes.body.message).toBe('Issuing bank is temporarily unreachable.');

    // Attempt 2: simulated EXPIRED outcome
    mockGateway.setFixtureBehavior(idemKey, { outcome: 'EXPIRED' });
    const expiredRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(502);
    expect(expiredRes.body.errorCode).toBe('PAYMENT_GATEWAY_INITIATION_FAILED');

    // Attempt 3: amount mismatch rejected before completing attempt
    mockGateway.setFixtureBehavior(idemKey, { outcome: 'CREATED', overrideAmountPaise: 100 });
    const mismatchRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(409);
    expect(mismatchRes.body.errorCode).toBe('PAYMENT_AMOUNT_MISMATCH');

    // Attempt 4: gateway timeout returns 504 safely
    const timeoutErr = Object.assign(new Error('connect ETIMEDOUT internal-ip:443'), {
      code: 'ETIMEDOUT',
    });
    mockGateway.setFixtureBehavior(idemKey, { outcome: 'FAILED', throwError: timeoutErr });
    const timeoutRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(504);
    expect(timeoutRes.body.errorCode).toBe('PAYMENT_GATEWAY_TIMEOUT');
    expect(timeoutRes.body.message).not.toContain('internal-ip');

    // Attempt 5: raw exception does not leak internal error text
    mockGateway.setFixtureBehavior(idemKey, {
      outcome: 'FAILED',
      throwError: new Error('INTERNAL_KEY_SECRET_ABC'),
    });
    const crashRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(502);
    expect(crashRes.body.errorCode).toBe('PAYMENT_GATEWAY_ERROR');
    expect(crashRes.body.message).not.toContain('INTERNAL_KEY_SECRET_ABC');

    // Attempt 6: succeeds after transient provider issues
    mockGateway.setFixtureBehavior(idemKey, { outcome: 'PENDING' });
    const recoveryRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(201);
    expect(recoveryRes.body.attemptNumber).toBe(6);
    expect(recoveryRes.body.attemptStatus).toBe(PaymentAttemptStatus.PENDING);

    const attempts = await prisma.paymentAttempt.findMany({
      where: { paymentId },
      orderBy: { attemptNumber: 'asc' },
    });
    expect(attempts.map((a) => a.attemptStatus)).toEqual([
      PaymentAttemptStatus.FAILED,
      PaymentAttemptStatus.EXPIRED,
      PaymentAttemptStatus.FAILED,
      PaymentAttemptStatus.FAILED,
      PaymentAttemptStatus.FAILED,
      PaymentAttemptStatus.PENDING,
    ]);
  });

  it('prevents duplicate initiation when active attempt exists and rejects unregistered providers', async () => {
    const unavailableRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', `gw-unavail-${Date.now()}`)
      .send({
        orderId: orderDuplicateInitId,
        provider: PaymentProvider.RAZORPAY,
      })
      .expect(503);
    expect(unavailableRes.body.errorCode).toBe('PAYMENT_PROVIDER_UNAVAILABLE');

    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', `gw-dup-${Date.now()}`)
      .send({
        orderId: orderDuplicateInitId,
        provider: PaymentProvider.MOCK,
      })
      .expect(201);
    const paymentId = payRes.body.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(201);

    const dupRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(409);
    expect(dupRes.body.errorCode).toBe('ACTIVE_ATTEMPT_ALREADY_EXISTS');
  });

  it('completes payment & confirms order on authoritative verification without altering fulfilment status', async () => {
    const payment = await prisma.payment.findFirstOrThrow({
      where: { orderId: orderPendingSuccessId },
      include: { attempts: true },
    });
    const attempt = payment.attempts[0];
    if (!attempt) {
      throw new Error('Expected initiated attempt to exist');
    }

    // Unverified proof (no provider transaction ref) must fail verification and keep order unpaid
    await prisma.paymentAttempt.update({
      where: { id: attempt.id },
      data: { providerPaymentRef: null },
    });
    await expect(
      paymentService.verifyAndApplyAttemptResult(payment.id, attempt.id),
    ).rejects.toThrow(/Authoritative gateway verification proof is required/);

    const orderBeforeVerify = await prisma.customerOrder.findUniqueOrThrow({
      where: { id: orderPendingSuccessId },
    });
    expect(orderBeforeVerify.orderStatus).toBe(OrderStatus.PENDING_PAYMENT);

    // Restore valid provider reference and execute authoritative verification
    const restoredTxRef = `mock_txn_${payment.paymentReference}_a1`;
    await prisma.paymentAttempt.update({
      where: { id: attempt.id },
      data: { providerPaymentRef: restoredTxRef },
    });

    const verified = await paymentService.verifyAndApplyAttemptResult(payment.id, attempt.id);
    expect(verified.status).toBe(PaymentStatus.CAPTURED);
    expect(verified.capturedAmountPaise).toBe(75000);
    expect(verified.attempts[0]?.attemptStatus).toBe(PaymentAttemptStatus.CAPTURED);

    const confirmedOrder = await prisma.customerOrder.findUniqueOrThrow({
      where: { id: orderPendingSuccessId },
      include: { fulfilment: true, statusHistory: true },
    });
    expect(confirmedOrder.orderStatus).toBe(OrderStatus.CONFIRMED);
    expect(confirmedOrder.fulfilment?.fulfilmentStatus).toBe(OrderFulfilmentStatus.PENDING);
    expect(confirmedOrder.statusHistory.some((h) => h.newStatus === OrderStatus.CONFIRMED)).toBe(
      true,
    );
  });

  it('preserves PostgreSQL idempotency across NestJS application restarts and handles expiry & cancellation', async () => {
    const restartKey = `restart-idem-${Date.now()}`;

    // Boot instance 1, create payment, and shut down instance 1
    const mod1 = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app1 = mod1.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app1);
    await app1.init();

    const firstRes = await request(app1.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', restartKey)
      .send({
        orderId: orderRestartExpiryId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.DEBIT_CARD,
      })
      .expect(201);
    await app1.close();

    // Boot fresh instance 2 (empty in-memory state) and replay same Idempotency-Key
    const mod2 = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const app2 = mod2.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app2);
    await app2.init();

    const replayRes = await request(app2.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', restartKey)
      .send({
        orderId: orderRestartExpiryId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.DEBIT_CARD,
      })
      .expect(200);
    await app2.close();

    expect(replayRes.body.id).toBe(firstRes.body.id);
    expect(replayRes.body.paymentReference).toBe(firstRes.body.paymentReference);

    // Create an attempt then expire the payment
    await request(app.getHttpServer())
      .post(`/api/v1/payments/${firstRes.body.id}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(201);

    const expiredPayment = await paymentService.expirePayment(firstRes.body.id, 'TTL reached');
    expect(expiredPayment.status).toBe(PaymentStatus.EXPIRED);
    expect(expiredPayment.attempts[0]?.attemptStatus).toBe(PaymentAttemptStatus.EXPIRED);

    // Subsequent attempt on expired payment is blocked
    await request(app.getHttpServer())
      .post(`/api/v1/payments/${firstRes.body.id}/attempts`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({})
      .expect(409);

    // Cancel flow on an eligible CREATED payment
    const cancelPayRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', `cancel-idem-${Date.now()}`)
      .send({
        orderId: orderCancelId,
        provider: PaymentProvider.MOCK,
      })
      .expect(201);
    const cancelledPayment = await paymentService.cancelPayment(
      cancelPayRes.body.id,
      'Customer abandoned before paying',
    );
    expect(cancelledPayment.status).toBe(PaymentStatus.CANCELLED);
  });
});
