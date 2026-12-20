import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { signActorTokenForTesting } from '../src/common/auth/hmac-actor-token.verifier';
import { PrismaService } from '../src/database/prisma.service';
import {
  GuestOtpVerificationStatus,
  OrderStatus,
  OrderType,
  PaymentAttemptStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  PaymentStatusChangeSource,
  RoleCode,
  UserType,
} from '../src/generated/prisma/client';
import { PaymentLifecycleService } from '../src/modules/payments/payment-lifecycle.service';
import { PaymentService } from '../src/modules/payments/payment.service';

describe('Task 10.2 Payment Idempotency & Lifecycle Services (e2e + PostgreSQL)', () => {
  const TEST_TOKEN_SECRET = 'dev-test-hmac-secret-minimum-32-characters-long';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let paymentService: PaymentService;
  let lifecycleService: PaymentLifecycleService;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdRoleIds: string[] = [];

  let customerAToken = '';
  let customerBToken = '';
  let supportStaffToken = '';
  let mainAdminToken = '';
  let guestToken = '';

  let customerAId = '';
  let customerAOrderId = '';
  let customerASecondOrderId = '';
  let customerACancelledOrderId = '';
  let guestOrderId = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SWAGGER_ENABLED = 'true';
    process.env.CORS_ORIGINS = 'http://localhost:3000';
    process.env.AUTH_TOKEN_SECRET = TEST_TOKEN_SECRET;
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
    paymentService = moduleRef.get(PaymentService);
    lifecycleService = moduleRef.get(PaymentLifecycleService);

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    const userA = await prisma.user.create({
      data: {
        mobileNumber: `+919110${suffix}1`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: { fullName: '[DEV-TEST] Customer A' },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(userA.id);
    customerAId = userA.customerProfile!.id;
    customerAToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: userA.id, exp },
      TEST_TOKEN_SECRET,
    );

    const userB = await prisma.user.create({
      data: {
        mobileNumber: `+919110${suffix}2`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: { fullName: '[DEV-TEST] Customer B' },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(userB.id);
    customerBToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: userB.id, exp },
      TEST_TOKEN_SECRET,
    );

    const supportRole = await prisma.role.upsert({
      where: { code: RoleCode.CUSTOMER_SUPPORT },
      update: {},
      create: { code: RoleCode.CUSTOMER_SUPPORT, name: 'Customer Support' },
    });
    createdRoleIds.push(supportRole.id);

    const adminRole = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: { code: RoleCode.MAIN_ADMIN, name: 'Main Admin' },
    });
    createdRoleIds.push(adminRole.id);

    const supportUser = await prisma.user.create({
      data: {
        mobileNumber: `+919110${suffix}3`,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Support Staff',
            employeeRef: `DEV-SUPP-${suffix}`,
            department: 'Support',
          },
        },
        userRoles: {
          create: { roleId: supportRole.id },
        },
      },
    });
    createdUserIds.push(supportUser.id);
    supportStaffToken = signActorTokenForTesting(
      { kind: 'STAFF', sub: supportUser.id, exp },
      TEST_TOKEN_SECRET,
    );

    const adminUser = await prisma.user.create({
      data: {
        mobileNumber: `+919110${suffix}4`,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Main Admin',
            employeeRef: `DEV-ADMIN-${suffix}`,
            department: 'Executive',
          },
        },
        userRoles: {
          create: { roleId: adminRole.id },
        },
      },
    });
    createdUserIds.push(adminUser.id);
    mainAdminToken = signActorTokenForTesting(
      { kind: 'STAFF', sub: adminUser.id, exp },
      TEST_TOKEN_SECRET,
    );

    const orderA = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-102-A-${suffix}`,
        customerId: customerAId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        productSubtotalPaise: 95000,
        totalPayablePaise: 95000,
      },
    });
    createdOrderIds.push(orderA.id);
    customerAOrderId = orderA.id;

    const orderA2 = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-102-A2-${suffix}`,
        customerId: customerAId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        productSubtotalPaise: 42000,
        totalPayablePaise: 42000,
      },
    });
    createdOrderIds.push(orderA2.id);
    customerASecondOrderId = orderA2.id;

    const cancelledOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-102-CAN-${suffix}`,
        customerId: customerAId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.CANCELLED,
        productSubtotalPaise: 30000,
        totalPayablePaise: 30000,
        cancelledAt: new Date(),
      },
    });
    createdOrderIds.push(cancelledOrder.id);
    customerACancelledOrderId = cancelledOrder.id;

    const guestOtpRef = `guest-otp-${suffix}`;
    const guestOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-102-GST-${suffix}`,
        guestName: '[DEV-TEST] Verified Guest',
        guestMobileNumber: `+919110${suffix}9`,
        guestOtpVerificationStatus: GuestOtpVerificationStatus.VERIFIED,
        guestOtpVerifiedAt: new Date(),
        guestOtpVerificationRef: guestOtpRef,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        productSubtotalPaise: 64000,
        totalPayablePaise: 64000,
      },
    });
    createdOrderIds.push(guestOrder.id);
    guestOrderId = guestOrder.id;
    guestToken = signActorTokenForTesting(
      {
        kind: 'GUEST',
        sub: guestOrder.id,
        orderId: guestOrder.id,
        otpVerificationRef: guestOtpRef,
        exp,
      },
      TEST_TOKEN_SECRET,
    );
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      const payments = await prisma.payment.findMany({
        where: { orderId: { in: createdOrderIds } },
        select: { id: true },
      });
      const paymentIds = payments.map((p) => p.id);
      if (paymentIds.length > 0) {
        await prisma.paymentStatusHistory.deleteMany({
          where: { paymentId: { in: paymentIds } },
        });
        await prisma.paymentAttempt.deleteMany({
          where: { paymentId: { in: paymentIds } },
        });
        await prisma.payment.deleteMany({
          where: { id: { in: paymentIds } },
        });
      }
      await prisma.notification.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.customerOrder.deleteMany({
        where: { id: { in: createdOrderIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.staffProfile.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.customerProfile.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (createdRoleIds.length > 0) {
      await prisma.userRole.deleteMany({ where: { roleId: { in: createdRoleIds } } });
      await prisma.rolePermission.deleteMany({ where: { roleId: { in: createdRoleIds } } });
      await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
    }
    await app.close();
  });

  it('rejects unauthenticated requests, frontend amount tampering, nonexistent, cancelled, and foreign orders', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Idempotency-Key', 'unauth-1')
      .send({ orderId: customerAOrderId, provider: PaymentProvider.MOCK })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', 'tamper-1')
      .send({ orderId: customerAOrderId, provider: PaymentProvider.MOCK, amount: 1 })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', 'missing-order-1')
      .send({ orderId: randomUUID(), provider: PaymentProvider.MOCK })
      .expect(404);

    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', 'cancelled-order-1')
      .send({ orderId: customerACancelledOrderId, provider: PaymentProvider.MOCK })
      .expect(409);

    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerBToken}`)
      .set('Idempotency-Key', 'wrong-owner-1')
      .send({ orderId: customerAOrderId, provider: PaymentProvider.MOCK })
      .expect(403);
  });

  it('creates idempotent payment, handles concurrent requests safely, and prevents duplicate active payments', async () => {
    const idemKey = `concurrent-idem-${Date.now()}`;

    const [res1, res2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', idemKey)
        .send({
          orderId: customerAOrderId,
          provider: PaymentProvider.MOCK,
          paymentMethod: PaymentMethod.UPI,
        }),
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', idemKey)
        .send({
          orderId: customerAOrderId,
          provider: PaymentProvider.MOCK,
          paymentMethod: PaymentMethod.UPI,
        }),
    ]);

    expect([200, 201]).toContain(res1.status);
    expect([200, 201]).toContain(res2.status);
    expect(res1.body.id).toBe(res2.body.id);
    expect(res1.body.expectedAmountPaise).toBe(95000);
    expect(res1.body.status).toBe(PaymentStatus.CREATED);
    expect(res1.body.safeMetadata).toBeUndefined();
    expect(res1.body.gatewayPaymentRef).toBeUndefined();
    expect(
      await prisma.paymentStatusHistory.count({
        where: { paymentId: res1.body.id as string },
      }),
    ).toBe(1);

    // Sequential replay returns 200 with same payment ID
    const replayRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        orderId: customerAOrderId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
      })
      .expect(200);

    expect(replayRes.body.id).toBe(res1.body.id);

    // Reusing same Idempotency-Key for a different order must fail with 409 Conflict
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        orderId: customerASecondOrderId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
      })
      .expect(409);

    // Different Idempotency-Key for same order must fail because an active payment exists
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `different-key-${Date.now()}`)
      .send({
        orderId: customerAOrderId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
      })
      .expect(409);

    const dbPayments = await prisma.payment.findMany({ where: { orderId: customerAOrderId } });
    expect(dbPayments).toHaveLength(1);
    expect(
      await prisma.paymentStatusHistory.count({
        where: { paymentId: res1.body.id as string },
      }),
    ).toBe(1);
  });

  it('enforces concurrent different-key race protection on second order, attempt lifecycle, and RBAC', async () => {
    const k1 = `race-a-${Date.now()}`;
    const k2 = `race-b-${Date.now()}`;

    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', k1)
        .send({ orderId: customerASecondOrderId, provider: PaymentProvider.MOCK }),
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', k2)
        .send({ orderId: customerASecondOrderId, provider: PaymentProvider.MOCK }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winnerBody = r1.status === 201 ? r1.body : r2.body;
    const paymentId = winnerBody.id as string;
    expect(
      await prisma.payment.findMany({ where: { orderId: customerASecondOrderId } }),
    ).toHaveLength(1);
    expect(await prisma.paymentStatusHistory.count({ where: { paymentId } })).toBe(1);

    // Create first attempt -> transitions payment CREATED -> PENDING
    const attempt1 = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({})
      .expect(201);

    expect(attempt1.body.attemptNumber).toBe(1);
    expect(attempt1.body.attemptStatus).toBe(PaymentAttemptStatus.INITIATED);

    // Concurrent/duplicate active attempt blocked
    await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({})
      .expect(409);

    // Mark attempt failed via service (preserves failed attempt, keeps order PENDING_PAYMENT)
    await paymentService.markAttemptFailed(
      attempt1.body.id as string,
      'BANK_DECLINED',
      'Payment could not be completed with your bank.',
    );

    const attempt2 = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({})
      .expect(201);

    expect(attempt2.body.attemptNumber).toBe(2);

    // Attempt to mark payment CAPTURED without verified gateway evidence fails & rolls back
    await expect(
      lifecycleService.transitionStatus({
        paymentId,
        toStatus: PaymentStatus.CAPTURED,
        changeSource: PaymentStatusChangeSource.ADMINISTRATOR,
        reason: 'Manual capture must be blocked',
      }),
    ).rejects.toThrow();

    // Failed transaction rollback leaves Payment status and history unchanged in PostgreSQL
    const historyCountBefore = await prisma.paymentStatusHistory.count({ where: { paymentId } });
    await expect(
      prisma.$transaction(async (tx) => {
        await lifecycleService.transitionStatus(
          {
            paymentId,
            toStatus: PaymentStatus.CAPTURED,
            changeSource: PaymentStatusChangeSource.WEBHOOK,
            reason: 'Verified capture rolled back by downstream failure',
            verifiedEvidence: {
              changeSource: PaymentStatusChangeSource.WEBHOOK,
              gatewayPaymentRef: `gw_rollback_${Date.now()}`,
              verifiedAmountPaise: 42000,
            },
          },
          tx,
        );
        throw new Error('Simulated downstream error forcing rollback');
      }),
    ).rejects.toThrow(/Simulated downstream error/);

    const paymentAfterRollback = await prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
    });
    const historyCountAfter = await prisma.paymentStatusHistory.count({ where: { paymentId } });
    expect(paymentAfterRollback.status).toBe(PaymentStatus.PENDING);
    expect(historyCountAfter).toBe(historyCountBefore);

    // Authorization checks:
    // Customer A can read own status
    const custStatus = await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}/status`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(custStatus.body.status).toBe(PaymentStatus.PENDING);
    expect(custStatus.body.attempts).toHaveLength(2);

    // Customer B cannot access Customer A's payment
    await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}/status`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .expect(403);

    // Customer A cannot access privileged endpoint
    await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(403);

    // Ordinary staff (CUSTOMER_SUPPORT) cannot access payment status or privileged details
    await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}/status`)
      .set('Authorization', `Bearer ${supportStaffToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', `Bearer ${supportStaffToken}`)
      .expect(403);

    // MAIN_ADMIN can access privileged payment details
    const adminDetail = await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(200);
    expect(adminDetail.body.customerId).toBe(customerAId);
  });

  it('supports verified guest payment initiation and documents payment routes in Swagger', async () => {
    let rolledBackPaymentId = '';
    await expect(
      prisma.$transaction(async (tx) => {
        const payment = await tx.payment.create({
          data: {
            paymentReference: `PAY-ROLLBACK-${randomUUID()}`,
            idempotencyKey: `rollback-${randomUUID()}`,
            orderId: guestOrderId,
            provider: PaymentProvider.MOCK,
            paymentMethod: PaymentMethod.UPI,
            status: PaymentStatus.CREATED,
            currency: 'INR',
            expectedAmountPaise: 64000,
          },
        });
        rolledBackPaymentId = payment.id;
        await tx.paymentStatusHistory.create({
          data: {
            paymentId: payment.id,
            previousStatus: null,
            newStatus: PaymentStatus.CREATED,
            changeSource: PaymentStatusChangeSource.BACKEND,
            reason: 'Payment initialization rolled back by test',
          },
        });
        throw new Error('Simulated payment initialization failure');
      }),
    ).rejects.toThrow('Simulated payment initialization failure');

    expect(
      await prisma.payment.findUnique({ where: { id: rolledBackPaymentId } }),
    ).toBeNull();
    expect(
      await prisma.paymentStatusHistory.count({ where: { paymentId: rolledBackPaymentId } }),
    ).toBe(0);

    const guestPayRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('x-guest-order-token', guestToken)
      .set('Idempotency-Key', `guest-idem-${Date.now()}`)
      .send({
        orderId: guestOrderId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
      })
      .expect(201);

    expect(guestPayRes.body.expectedAmountPaise).toBe(64000);

    await request(app.getHttpServer())
      .get(`/api/v1/payments/orders/${guestOrderId}`)
      .set('x-guest-order-token', guestToken)
      .expect(200);

    const swaggerRes = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);
    expect(swaggerRes.body.paths['/api/v1/payments']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/payments/{paymentId}/status']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/payments/orders/{orderId}']).toBeDefined();
  });
});
