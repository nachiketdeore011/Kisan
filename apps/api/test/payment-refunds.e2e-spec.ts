import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { PAYMENT_REFUND_QUEUE_NAME, type PaymentRefundJobData } from '@kisan/contracts';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { signActorTokenForTesting } from '../src/common/auth/hmac-actor-token.verifier';
import { PrismaService } from '../src/database/prisma.service';
import {
  AccountStatus,
  GuestOtpVerificationStatus,
  OrderStatus,
  OrderType,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  RefundAttemptStatus,
  RefundStatus,
  RoleCode,
  UserType,
} from '../src/generated/prisma/client';
import { REFUND_ERROR_CODES } from '../src/modules/payments/refunds/refund-errors';
import { RefundService } from '../src/modules/payments/refunds/refund.service';

describe('Task 12 Payment Refund Endpoints & Error Contracts (e2e + PostgreSQL + BullMQ)', () => {
  const TEST_TOKEN_SECRET = 'dev-test-hmac-secret-minimum-32-characters-long';
  const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let refundService: RefundService;
  let refundWorker: Worker<PaymentRefundJobData>;
  let workerRedis: Redis;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];

  let customerAToken = '';
  let customerBToken = '';
  let plainStaffToken = '';
  let creatorStaffToken = '';
  let nonMainAdminApproverToken = '';
  let readerStaffToken = '';
  let mainAdminToken = '';
  let suspendedStaffToken = '';
  let guestToken = '';
  let unverifiedGuestToken = '';
  let expiredGuestToken = '';
  let expiredCustomerToken = '';
  let expiredStaffToken = '';

  let customerAId = '';
  let customerBId = '';

  let capturedOrderId = '';
  let capturedPaymentId = '';
  let rejectTestOrderId = '';
  let uncapturedOrderId = '';
  let zeroPaymentOrderId = '';
  let concurrentOrderId = '';
  let dupApproveOrderId = '';
  let guestOrderId = '';
  let unverifiedGuestOrderId = '';

  function expectStandardErrorEnvelope(
    res: request.Response,
    expectedStatus: number,
    expectedCode: string,
  ) {
    expect(res.status).toBe(expectedStatus);
    expect(res.body).toEqual(
      expect.objectContaining({
        statusCode: expectedStatus,
        code: expectedCode,
        message: expect.any(String),
        details: expect.any(Array),
        requestId: expect.any(String),
        timestamp: expect.any(String),
      }),
    );
    expect(Number.isNaN(Date.parse(res.body.timestamp as string))).toBe(false);
    expect(res.body.stack).toBeUndefined();
    expect(res.body.errorCode).toBeUndefined();
  }

  async function waitForRefundProcessed(refundId: string, timeoutMs = 7000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const row = await prisma.refund.findUnique({ where: { id: refundId } });
      if (row && row.status === RefundStatus.PROCESSED) {
        return row;
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    const last = await prisma.refund.findUnique({ where: { id: refundId } });
    throw new Error(`Timed out waiting for refund ${refundId} PROCESSED; got ${last?.status}`);
  }

  async function createCapturedOrder(code: string, amountPaise: number, suffix: string) {
    const order = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-RFND-${code}-${suffix}`,
        customerId: customerAId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.CONFIRMED,
        currency: 'INR',
        productSubtotalPaise: amountPaise,
        totalPayablePaise: amountPaise,
        confirmedAt: new Date(),
      },
    });
    createdOrderIds.push(order.id);

    const payment = await prisma.payment.create({
      data: {
        paymentReference: `PAY-RFND-${code}-${suffix}`,
        idempotencyKey: `idem-pay-rfnd-${code}-${suffix}`,
        orderId: order.id,
        customerId: customerAId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
        status: PaymentStatus.CAPTURED,
        currency: 'INR',
        expectedAmountPaise: amountPaise,
        capturedAmountPaise: amountPaise,
        gatewayPaymentRef: `mock_txn_rfnd_${code}_${suffix}`,
        gatewayOrderRef: `mock_ord_rfnd_${code}_${suffix}`,
        completedAt: new Date(),
      },
    });

    return { orderId: order.id, paymentId: payment.id };
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SWAGGER_ENABLED = 'true';
    process.env.CORS_ORIGINS = 'http://localhost:3000';
    process.env.AUTH_TOKEN_SECRET = TEST_TOKEN_SECRET;
    process.env.PAYMENT_PROVIDER = 'MOCK';
    process.env.MOCK_PAYMENT_DEFAULT_OUTCOME = 'CREATED';
    process.env.REFUND_REQUEST_BODY_LIMIT_BYTES = String(256 * 1024);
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
    refundService = moduleRef.get(RefundService);

    workerRedis = new Redis(REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
    refundWorker = new Worker<PaymentRefundJobData>(
      PAYMENT_REFUND_QUEUE_NAME,
      async (job) => {
        await refundService.processApprovedRefund(job.data.refundId, job.data.correlationId);
      },
      { connection: workerRedis, concurrency: 2 },
    );
    await refundWorker.waitUntilReady();

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const expiredExp = Math.floor(Date.now() / 1000) - 60;

    const userA = await prisma.user.create({
      data: {
        mobileNumber: `+919440${suffix}1`,
        userType: UserType.CUSTOMER,
        customerProfile: { create: { fullName: '[DEV-TEST] Refund Cust A' } },
      },
      include: { customerProfile: true },
    });
    const userB = await prisma.user.create({
      data: {
        mobileNumber: `+919440${suffix}2`,
        userType: UserType.CUSTOMER,
        customerProfile: { create: { fullName: '[DEV-TEST] Refund Cust B' } },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(userA.id, userB.id);
    customerAId = userA.customerProfile!.id;
    customerBId = userB.customerProfile!.id;

    customerAToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: userA.id, exp },
      TEST_TOKEN_SECRET,
    );
    expiredCustomerToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: userA.id, exp: expiredExp },
      TEST_TOKEN_SECRET,
    );
    customerBToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: userB.id, exp },
      TEST_TOKEN_SECRET,
    );

    const createPerm = await prisma.permission.upsert({
      where: { identifier: 'refunds.create' },
      update: {},
      create: {
        identifier: 'refunds.create',
        description: 'Create refunds',
        resource: 'refunds',
        action: 'create',
        isFinancial: true,
        isAdminOnly: true,
      },
    });
    const approvePerm = await prisma.permission.upsert({
      where: { identifier: 'refunds.approve' },
      update: {},
      create: {
        identifier: 'refunds.approve',
        description: 'Approve refunds',
        resource: 'refunds',
        action: 'approve',
        isFinancial: true,
        isAdminOnly: true,
      },
    });
    const readPerm = await prisma.permission.upsert({
      where: { identifier: 'refunds.read' },
      update: {},
      create: {
        identifier: 'refunds.read',
        description: 'Read refunds',
        resource: 'refunds',
        action: 'read',
        isFinancial: true,
        isAdminOnly: true,
      },
    });

    const supportRole = await prisma.role.upsert({
      where: { code: RoleCode.CUSTOMER_SUPPORT },
      update: {},
      create: { code: RoleCode.CUSTOMER_SUPPORT, name: 'Customer Support' },
    });
    const opsRole = await prisma.role.upsert({
      where: { code: RoleCode.OPERATIONS_MANAGER },
      update: {},
      create: { code: RoleCode.OPERATIONS_MANAGER, name: 'Operations Manager' },
    });
    const analystRole = await prisma.role.upsert({
      where: { code: RoleCode.READ_ONLY_ANALYST },
      update: {},
      create: { code: RoleCode.READ_ONLY_ANALYST, name: 'Read Only Analyst' },
    });
    const financeNonMainRole = await prisma.role.upsert({
      where: { code: RoleCode.MARKETING_STAFF },
      update: {},
      create: { code: RoleCode.MARKETING_STAFF, name: 'Scoped Refund Tester' },
    });
    const mainAdminRole = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: { code: RoleCode.MAIN_ADMIN, name: 'Main Admin' },
    });

    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: opsRole.id, permissionId: createPerm.id } },
      update: {},
      create: { roleId: opsRole.id, permissionId: createPerm.id },
    });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: opsRole.id, permissionId: readPerm.id } },
      update: {},
      create: { roleId: opsRole.id, permissionId: readPerm.id },
    });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: analystRole.id, permissionId: readPerm.id } },
      update: {},
      create: { roleId: analystRole.id, permissionId: readPerm.id },
    });
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: { roleId: financeNonMainRole.id, permissionId: createPerm.id },
      },
      update: {},
      create: { roleId: financeNonMainRole.id, permissionId: createPerm.id },
    });
    await prisma.rolePermission.upsert({
      where: {
        roleId_permissionId: { roleId: financeNonMainRole.id, permissionId: approvePerm.id },
      },
      update: {},
      create: { roleId: financeNonMainRole.id, permissionId: approvePerm.id },
    });

    const makeStaff = async (code: string, roleId: string) => {
      const user = await prisma.user.create({
        data: {
          mobileNumber: `+919440${suffix}${code}`,
          userType: UserType.STAFF,
          staffProfile: {
            create: {
              fullName: `[DEV-TEST] Refund Staff ${code}`,
              employeeRef: `EMP-RF-${code}-${suffix}`,
              department: 'Finance',
            },
          },
          userRoles: { create: { roleId } },
        },
      });
      createdUserIds.push(user.id);
      return signActorTokenForTesting({ kind: 'STAFF', sub: user.id, exp }, TEST_TOKEN_SECRET);
    };

    plainStaffToken = await makeStaff('3', supportRole.id);
    creatorStaffToken = await makeStaff('4', opsRole.id);
    readerStaffToken = await makeStaff('5', analystRole.id);
    nonMainAdminApproverToken = await makeStaff('6', financeNonMainRole.id);
    mainAdminToken = await makeStaff('7', mainAdminRole.id);

    const suspendedUser = await prisma.user.create({
      data: {
        mobileNumber: `+919440${suffix}8`,
        userType: UserType.STAFF,
        accountStatus: AccountStatus.SUSPENDED,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Suspended Staff',
            employeeRef: `EMP-RF-SUSP-${suffix}`,
            department: 'Finance',
          },
        },
        userRoles: { create: { roleId: mainAdminRole.id } },
      },
    });
    createdUserIds.push(suspendedUser.id);
    suspendedStaffToken = signActorTokenForTesting(
      { kind: 'STAFF', sub: suspendedUser.id, exp },
      TEST_TOKEN_SECRET,
    );
    expiredStaffToken = signActorTokenForTesting(
      { kind: 'STAFF', sub: createdUserIds[createdUserIds.length - 2]!, exp: expiredExp },
      TEST_TOKEN_SECRET,
    );

    const cap = await createCapturedOrder('CAP', 100000, suffix);
    capturedOrderId = cap.orderId;
    capturedPaymentId = cap.paymentId;

    const rej = await createCapturedOrder('REJ', 50000, suffix);
    rejectTestOrderId = rej.orderId;

    const conc = await createCapturedOrder('CONC', 100000, suffix);
    concurrentOrderId = conc.orderId;

    const dupApp = await createCapturedOrder('DUPAPP', 50000, suffix);
    dupApproveOrderId = dupApp.orderId;

    const uncapOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-RFND-UNCAP-${suffix}`,
        customerId: customerAId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 40000,
        totalPayablePaise: 40000,
      },
    });
    createdOrderIds.push(uncapOrder.id);
    uncapturedOrderId = uncapOrder.id;
    await prisma.payment.create({
      data: {
        paymentReference: `PAY-RFND-UNCAP-${suffix}`,
        idempotencyKey: `idem-pay-uncap-${suffix}`,
        orderId: uncapOrder.id,
        customerId: customerAId,
        provider: PaymentProvider.MOCK,
        status: PaymentStatus.PENDING,
        currency: 'INR',
        expectedAmountPaise: 40000,
      },
    });

    const zeroOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-RFND-ZERO-${suffix}`,
        customerId: customerBId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 25000,
        totalPayablePaise: 25000,
      },
    });
    createdOrderIds.push(zeroOrder.id);
    zeroPaymentOrderId = zeroOrder.id;

    const gOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-RFND-GUEST-${suffix}`,
        customerId: null,
        guestName: '[DEV-TEST] Guest',
        guestMobileNumber: `+919449${suffix}0`,
        guestOtpVerificationStatus: GuestOtpVerificationStatus.VERIFIED,
        guestOtpVerificationRef: `otp-rfnd-${suffix}`,
        guestOtpVerifiedAt: new Date(),
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.CONFIRMED,
        currency: 'INR',
        productSubtotalPaise: 30000,
        totalPayablePaise: 30000,
        confirmedAt: new Date(),
      },
    });
    createdOrderIds.push(gOrder.id);
    guestOrderId = gOrder.id;
    guestToken = signActorTokenForTesting(
      {
        kind: 'GUEST',
        sub: gOrder.id,
        orderId: gOrder.id,
        otpVerificationRef: `otp-rfnd-${suffix}`,
        exp,
      },
      TEST_TOKEN_SECRET,
    );
    expiredGuestToken = signActorTokenForTesting(
      {
        kind: 'GUEST',
        sub: gOrder.id,
        orderId: gOrder.id,
        otpVerificationRef: `otp-rfnd-${suffix}`,
        exp: expiredExp,
      },
      TEST_TOKEN_SECRET,
    );

    const unvGuestOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-RFND-GUEST-UNV-${suffix}`,
        customerId: null,
        guestName: '[DEV-TEST] Unverified Guest',
        guestMobileNumber: `+919449${suffix}1`,
        guestOtpVerificationStatus: GuestOtpVerificationStatus.PENDING,
        guestOtpVerificationRef: `otp-pending-${suffix}`,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        productSubtotalPaise: 15000,
        totalPayablePaise: 15000,
      },
    });
    createdOrderIds.push(unvGuestOrder.id);
    unverifiedGuestOrderId = unvGuestOrder.id;
    unverifiedGuestToken = signActorTokenForTesting(
      {
        kind: 'GUEST',
        sub: unvGuestOrder.id,
        orderId: unvGuestOrder.id,
        otpVerificationRef: `otp-pending-${suffix}`,
        exp,
      },
      TEST_TOKEN_SECRET,
    );
  });

  afterAll(async () => {
    if (refundWorker) {
      await refundWorker.close().catch(() => undefined);
    }
    if (workerRedis) {
      workerRedis.disconnect();
    }
    if (createdOrderIds.length > 0) {
      const refunds = await prisma.refund.findMany({
        where: { orderId: { in: createdOrderIds } },
        select: { id: true },
      });
      const refundIds = refunds.map((r) => r.id);
      if (refundIds.length > 0) {
        await prisma.refundStatusHistory.deleteMany({ where: { refundId: { in: refundIds } } });
        await prisma.refundAttempt.deleteMany({ where: { refundId: { in: refundIds } } });
        await prisma.refund.deleteMany({ where: { id: { in: refundIds } } });
      }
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

  it('POST /api/v1/admin/orders/:orderId/refunds enforces full error matrix, idempotency, balance checks, and concurrency', async () => {
    // 1. Missing auth -> 401 AUTHENTICATION_REQUIRED
    const r401 = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .send({ amountPaise: 10000, reason: 'Missing token test' });
    expectStandardErrorEnvelope(r401, 401, REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED);

    // 2. Unsupported Content-Type -> 415 REFUND_CONTENT_TYPE_UNSUPPORTED
    const r415 = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Content-Type', 'text/plain')
      .send('amountPaise=100');
    expectStandardErrorEnvelope(r415, 415, REFUND_ERROR_CODES.REFUND_CONTENT_TYPE_UNSUPPORTED);

    // 3. Payload too large -> 413 REFUND_REQUEST_TOO_LARGE
    const r413 = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ amountPaise: 10000, reason: 'x'.repeat(270 * 1024) }));
    expectStandardErrorEnvelope(r413, 413, REFUND_ERROR_CODES.REFUND_REQUEST_TOO_LARGE);

    // 4. Input validation errors (unexpected field, missing amount, zero/negative amount, currency, reason, note)
    const rUnexpected = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-1')
      .send({ amountPaise: 10000, reason: 'Valid reason here', unexpectedField: true });
    expectStandardErrorEnvelope(rUnexpected, 400, REFUND_ERROR_CODES.REFUND_REQUEST_INVALID);

    const rAmtMissing = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-2')
      .send({ reason: 'Missing amount test' });
    expectStandardErrorEnvelope(rAmtMissing, 400, REFUND_ERROR_CODES.REFUND_AMOUNT_REQUIRED);

    const rAmtZero = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-3')
      .send({ amountPaise: 0, reason: 'Zero amount test' });
    expectStandardErrorEnvelope(rAmtZero, 400, REFUND_ERROR_CODES.REFUND_AMOUNT_INVALID);
    expect(rAmtZero.body.details[0]).toEqual(
      expect.objectContaining({ field: 'amountPaise', code: 'MINIMUM_VALUE' }),
    );

    const rAmtNeg = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-4')
      .send({ amountPaise: -500, reason: 'Negative amount test' });
    expectStandardErrorEnvelope(rAmtNeg, 400, REFUND_ERROR_CODES.REFUND_AMOUNT_INVALID);

    const rAmtFloat = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-4b')
      .send({ amountPaise: 100.5, reason: 'Non-integer amount test' });
    expectStandardErrorEnvelope(rAmtFloat, 400, REFUND_ERROR_CODES.REFUND_AMOUNT_INVALID);

    const rNoteInvalid = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-4c')
      .send({ amountPaise: 10000, reason: 'Valid reason here', note: 'n'.repeat(501) });
    expectStandardErrorEnvelope(rNoteInvalid, 400, REFUND_ERROR_CODES.REFUND_NOTE_INVALID);

    const rMalformedJson = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Content-Type', 'application/json')
      .send('{"amountPaise": ');
    expectStandardErrorEnvelope(rMalformedJson, 400, REFUND_ERROR_CODES.REFUND_REQUEST_INVALID);

    const rBadOrderUuid = await request(app.getHttpServer())
      .post('/api/v1/admin/orders/not-a-uuid/refunds')
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-uuid-1')
      .send({ amountPaise: 10000, reason: 'Valid reason here' });
    expectStandardErrorEnvelope(rBadOrderUuid, 400, REFUND_ERROR_CODES.REFUND_REQUEST_INVALID);

    const rCur = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-5')
      .send({ amountPaise: 10000, currency: 'USD', reason: 'Unsupported currency test' });
    expectStandardErrorEnvelope(rCur, 400, REFUND_ERROR_CODES.REFUND_CURRENCY_UNSUPPORTED);

    const rReasonMissing = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-6')
      .send({ amountPaise: 10000 });
    expectStandardErrorEnvelope(rReasonMissing, 400, REFUND_ERROR_CODES.REFUND_REASON_REQUIRED);

    const rReasonShort = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'val-7')
      .send({ amountPaise: 10000, reason: 'abc' });
    expectStandardErrorEnvelope(rReasonShort, 400, REFUND_ERROR_CODES.REFUND_REASON_INVALID);

    // 5. Missing permission -> 403 REFUND_PERMISSION_DENIED
    const rPermDenied = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${plainStaffToken}`)
      .set('Idempotency-Key', 'perm-1')
      .send({ amountPaise: 10000, reason: 'Unauthorized staff attempt' });
    expectStandardErrorEnvelope(rPermDenied, 403, REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED);

    // 6. Missing / bad idempotency keys
    const rMissingKey = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .send({ amountPaise: 10000, reason: 'Missing key test' });
    expectStandardErrorEnvelope(
      rMissingKey,
      400,
      REFUND_ERROR_CODES.REFUND_IDEMPOTENCY_KEY_REQUIRED,
    );

    const rBadKey = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'bad key with spaces!')
      .send({ amountPaise: 10000, reason: 'Invalid key test' });
    expectStandardErrorEnvelope(rBadKey, 400, REFUND_ERROR_CODES.REFUND_IDEMPOTENCY_KEY_INVALID);

    // 7. Missing order / payment / uncaptured payment / exceeds captured
    const rNoOrder = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${randomUUID()}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'no-order-1')
      .send({ amountPaise: 10000, reason: 'Missing order test' });
    expectStandardErrorEnvelope(rNoOrder, 404, REFUND_ERROR_CODES.REFUND_ORDER_NOT_FOUND);

    const rNoPay = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${zeroPaymentOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'no-pay-1')
      .send({ amountPaise: 10000, reason: 'Missing payment test' });
    expectStandardErrorEnvelope(rNoPay, 404, REFUND_ERROR_CODES.REFUND_PAYMENT_NOT_FOUND);

    const rUncap = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${uncapturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'uncap-1')
      .send({ amountPaise: 10000, reason: 'Uncaptured payment test' });
    expectStandardErrorEnvelope(rUncap, 409, REFUND_ERROR_CODES.REFUND_PAYMENT_NOT_ELIGIBLE);

    const rExceed = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', 'exceed-1')
      .send({ amountPaise: 200000, reason: 'Exceeds captured payment test' });
    expectStandardErrorEnvelope(
      rExceed,
      409,
      REFUND_ERROR_CODES.REFUND_AMOUNT_EXCEEDS_CAPTURED_AMOUNT,
    );

    // 8. Create valid refund (60000 of 100000), replay idempotently, conflict on mismatched key, duplicate request, insufficient balance
    const idem1 = `create-ok-${Date.now()}`;
    const c1 = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', idem1)
      .send({ amountPaise: 60000, reason: 'Damaged seal on bottle one' })
      .expect(201);
    expect(c1.body.status).toBe(RefundStatus.PENDING_APPROVAL);
    expect(c1.body.amountPaise).toBe(60000);

    const cReplay = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', idem1)
      .send({ amountPaise: 60000, reason: 'Damaged seal on bottle one' })
      .expect(200);
    expect(cReplay.body.id).toBe(c1.body.id);

    const rIdemConflict = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', idem1)
      .send({ amountPaise: 50000, reason: 'Damaged seal on bottle one' });
    expectStandardErrorEnvelope(rIdemConflict, 409, REFUND_ERROR_CODES.REFUND_IDEMPOTENCY_CONFLICT);

    const rDupEquivalent = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', `dup-equiv-${Date.now()}`)
      .send({ amountPaise: 60000, reason: 'Damaged seal on bottle one' });
    expectStandardErrorEnvelope(rDupEquivalent, 409, REFUND_ERROR_CODES.REFUND_DUPLICATE_REQUEST);

    const rDupActive = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', `dup-other-${Date.now()}`)
      .send({ amountPaise: 40000, reason: 'Damaged bottle two partial refund' })
      .expect(201);
    expect(rDupActive.body.amountPaise).toBe(40000);

    const rInsuff = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', `insuff-${Date.now()}`)
      .send({ amountPaise: 1000, reason: 'Over remaining balance check' });
    expectStandardErrorEnvelope(
      rInsuff,
      409,
      REFUND_ERROR_CODES.REFUND_INSUFFICIENT_REMAINING_BALANCE,
    );
    expect(rInsuff.body.details[0]).toEqual(
      expect.objectContaining({
        field: 'amountPaise',
        code: 'INSUFFICIENT_BALANCE',
        availableAmountPaise: 0,
      }),
    );

    // 9. Concurrent refund requests competing for the exact 100000 balance
    const [conc1, conc2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/admin/orders/${concurrentOrderId}/refunds`)
        .set('Authorization', `Bearer ${creatorStaffToken}`)
        .set('Idempotency-Key', `conc-a-${Date.now()}`)
        .send({ amountPaise: 70000, reason: 'Concurrent request A' }),
      request(app.getHttpServer())
        .post(`/api/v1/admin/orders/${concurrentOrderId}/refunds`)
        .set('Authorization', `Bearer ${creatorStaffToken}`)
        .set('Idempotency-Key', `conc-b-${Date.now()}`)
        .send({ amountPaise: 70000, reason: 'Concurrent request B' }),
    ]);

    const concStatuses = [conc1.status, conc2.status].sort();
    expect(concStatuses).toEqual([201, 409]);
    const loser = conc1.status === 409 ? conc1 : conc2;
    expectStandardErrorEnvelope(
      loser,
      409,
      REFUND_ERROR_CODES.REFUND_INSUFFICIENT_REMAINING_BALANCE,
    );
  });

  it('enforces /approve, /reject, /admin/refunds/:id, /admin/refunds, and /orders/:orderId/refunds contracts', async () => {
    // Prepare pending refund on capturedOrderId (we have 60000 & 40000 pending refunds on capturedOrderId)
    const pendingRefunds = await prisma.refund.findMany({
      where: { orderId: capturedOrderId },
      orderBy: { amountPaise: 'desc' },
    });
    const firstRefund = pendingRefunds[0]!; // 60000
    const secondRefund = pendingRefunds[1]!; // 40000

    // --- Endpoint #2: APPROVE contracts ---
    const app401 = await request(app.getHttpServer()).post(
      `/api/v1/admin/refunds/${firstRefund.id}/approve`,
    );
    expectStandardErrorEnvelope(app401, 401, REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED);

    const app400 = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${firstRefund.id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(app400, 400, REFUND_ERROR_CODES.REFUND_APPROVAL_REASON_REQUIRED);

    const app403NoPerm = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${firstRefund.id}/approve`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .send({ reason: 'Missing approve permission' });
    expectStandardErrorEnvelope(app403NoPerm, 403, REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED);

    // Non-MAIN_ADMIN with refunds.approve cannot approve
    const app403MainAdmin = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${firstRefund.id}/approve`)
      .set('Authorization', `Bearer ${nonMainAdminApproverToken}`)
      .send({ reason: 'Non MAIN_ADMIN attempting approval' });
    expectStandardErrorEnvelope(
      app403MainAdmin,
      403,
      REFUND_ERROR_CODES.REFUND_MAIN_ADMIN_REQUIRED,
    );

    // Self-approval without MAIN_ADMIN -> REFUND_SELF_APPROVAL_NOT_ALLOWED
    const selfCreated = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${rejectTestOrderId}/refunds`)
      .set('Authorization', `Bearer ${nonMainAdminApproverToken}`)
      .set('Idempotency-Key', `self-create-${Date.now()}`)
      .send({ amountPaise: 25000, reason: 'Created by non-MAIN_ADMIN approver' })
      .expect(201);

    const appSelfForbidden = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${selfCreated.body.id}/approve`)
      .set('Authorization', `Bearer ${nonMainAdminApproverToken}`)
      .send({ reason: 'Attempting self approval' });
    expectStandardErrorEnvelope(
      appSelfForbidden,
      403,
      REFUND_ERROR_CODES.REFUND_SELF_APPROVAL_NOT_ALLOWED,
    );

    const app404 = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${randomUUID()}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Missing refund ID' });
    expectStandardErrorEnvelope(app404, 404, REFUND_ERROR_CODES.REFUND_NOT_FOUND);

    // MAIN_ADMIN approves firstRefund (60000) -> 202 Accepted + worker settles PARTIALLY_REFUNDED
    const appOk1 = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${firstRefund.id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved partial refund after return QC' })
      .expect(202);
    expect(appOk1.body.status).toBe(RefundStatus.APPROVED);

    await waitForRefundProcessed(firstRefund.id);

    const payPartial = await prisma.payment.findUniqueOrThrow({ where: { id: capturedPaymentId } });
    expect(payPartial.status).toBe(PaymentStatus.PARTIALLY_REFUNDED);
    expect(payPartial.refundedAmountPaise).toBe(60000);
    expect(payPartial.reservedRefundPaise).toBe(40000);

    // Re-approving processed refund returns 409 REFUND_ALREADY_PROCESSED
    const appAlready = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${firstRefund.id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Duplicate approve after completion' });
    expectStandardErrorEnvelope(appAlready, 409, REFUND_ERROR_CODES.REFUND_ALREADY_PROCESSED);

    // Approve remaining refund (40000) -> payment transitions to REFUNDED; further requests fail REFUND_PAYMENT_ALREADY_FULLY_REFUNDED
    await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${secondRefund.id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved second partial refund' })
      .expect(202);
    await waitForRefundProcessed(secondRefund.id);

    const payFull = await prisma.payment.findUniqueOrThrow({ where: { id: capturedPaymentId } });
    expect(payFull.status).toBe(PaymentStatus.REFUNDED);
    expect(payFull.refundedAmountPaise).toBe(100000);
    expect(payFull.reservedRefundPaise).toBe(0);

    const fullCreateRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', `full-ref-check-${Date.now()}`)
      .send({ amountPaise: 1000, reason: 'Payment already fully refunded' });
    expectStandardErrorEnvelope(
      fullCreateRes,
      409,
      REFUND_ERROR_CODES.REFUND_PAYMENT_ALREADY_FULLY_REFUNDED,
    );

    // --- Endpoint #3: REJECT contracts ---
    const rejMissingReason = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${selfCreated.body.id}/reject`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(
      rejMissingReason,
      400,
      REFUND_ERROR_CODES.REFUND_REJECTION_REASON_REQUIRED,
    );

    const rejMainAdminOnly = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${selfCreated.body.id}/reject`)
      .set('Authorization', `Bearer ${nonMainAdminApproverToken}`)
      .send({ reason: 'Non MAIN_ADMIN attempting reject' });
    expectStandardErrorEnvelope(
      rejMainAdminOnly,
      403,
      REFUND_ERROR_CODES.REFUND_MAIN_ADMIN_REQUIRED,
    );

    const rejOk = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${selfCreated.body.id}/reject`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Product seal broken by customer' })
      .expect(200);
    expect(rejOk.body.status).toBe(RefundStatus.REJECTED);

    // Rejecting again returns 409 REFUND_ALREADY_REJECTED; approving rejected returns 409 REFUND_ALREADY_REJECTED
    const rejDup = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${selfCreated.body.id}/reject`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Duplicate reject attempt' });
    expectStandardErrorEnvelope(rejDup, 409, REFUND_ERROR_CODES.REFUND_ALREADY_REJECTED);

    const appRejected = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${selfCreated.body.id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Cannot approve rejected refund' });
    expectStandardErrorEnvelope(appRejected, 409, REFUND_ERROR_CODES.REFUND_ALREADY_REJECTED);

    // --- Endpoint #4 & #5: ADMIN READ & LIST contracts ---
    const get401 = await request(app.getHttpServer()).get(
      `/api/v1/admin/refunds/${firstRefund.id}`,
    );
    expectStandardErrorEnvelope(get401, 401, REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED);

    const get403 = await request(app.getHttpServer())
      .get(`/api/v1/admin/refunds/${firstRefund.id}`)
      .set('Authorization', `Bearer ${plainStaffToken}`);
    expectStandardErrorEnvelope(get403, 403, REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED);

    const getBadId = await request(app.getHttpServer())
      .get('/api/v1/admin/refunds/not-a-uuid')
      .set('Authorization', `Bearer ${readerStaffToken}`);
    expectStandardErrorEnvelope(getBadId, 400, REFUND_ERROR_CODES.REFUND_QUERY_INVALID);

    const get404 = await request(app.getHttpServer())
      .get(`/api/v1/admin/refunds/${randomUUID()}`)
      .set('Authorization', `Bearer ${readerStaffToken}`);
    expectStandardErrorEnvelope(get404, 404, REFUND_ERROR_CODES.REFUND_NOT_FOUND);

    const getOk = await request(app.getHttpServer())
      .get(`/api/v1/admin/refunds/${firstRefund.id}`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(getOk.body.id).toBe(firstRefund.id);
    expect(getOk.body.status).toBe(RefundStatus.PROCESSED);
    expect(getOk.body.attempts[0]?.attemptStatus).toBe(RefundAttemptStatus.SUCCEEDED);

    const listBadPage = await request(app.getHttpServer())
      .get('/api/v1/admin/refunds?page=0&limit=500')
      .set('Authorization', `Bearer ${readerStaffToken}`);
    expectStandardErrorEnvelope(listBadPage, 400, REFUND_ERROR_CODES.REFUND_QUERY_INVALID);

    const listBadDate = await request(app.getHttpServer())
      .get('/api/v1/admin/refunds?fromDate=2026-12-20T00:00:00Z&toDate=2026-12-01T00:00:00Z')
      .set('Authorization', `Bearer ${readerStaffToken}`);
    expectStandardErrorEnvelope(listBadDate, 400, REFUND_ERROR_CODES.REFUND_QUERY_INVALID);

    const listOk = await request(app.getHttpServer())
      .get(`/api/v1/admin/refunds?orderId=${capturedOrderId}&page=1&limit=10`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(listOk.body.items).toHaveLength(2);
    expect(listOk.body.pagination.total).toBe(2);

    // --- Endpoint #6: CUSTOMER / GUEST REFUND STATUS contracts ---
    const cust401 = await request(app.getHttpServer()).get(
      `/api/v1/orders/${capturedOrderId}/refunds`,
    );
    expectStandardErrorEnvelope(cust401, 401, REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED);

    // Foreign customer gets 404 REFUND_ORDER_NOT_FOUND (resource concealment)
    const custForeign404 = await request(app.getHttpServer())
      .get(`/api/v1/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${customerBToken}`);
    expectStandardErrorEnvelope(custForeign404, 404, REFUND_ERROR_CODES.REFUND_ORDER_NOT_FOUND);

    // Owning customer sees safe list without internal notes or admin user IDs
    const custOk = await request(app.getHttpServer())
      .get(`/api/v1/orders/${capturedOrderId}/refunds`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(custOk.body.orderId).toBe(capturedOrderId);
    expect(custOk.body.refunds).toHaveLength(2);
    expect(custOk.body.refunds[0].internalNote).toBeUndefined();
    expect(custOk.body.refunds[0].approvedByUserId).toBeUndefined();

    // Verified guest sees empty list cleanly
    const guestOk = await request(app.getHttpServer())
      .get(`/api/v1/orders/${guestOrderId}/refunds`)
      .set('x-guest-order-token', guestToken)
      .expect(200);
    expect(guestOk.body).toEqual({ orderId: guestOrderId, refunds: [] });

    // Swagger documents all 6 refund paths, security schemes, and error responses
    const swaggerRes = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);
    expect(swaggerRes.body.components?.securitySchemes?.bearer).toBeDefined();
    expect(swaggerRes.body.components?.securitySchemes?.['guest-order-token']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/admin/orders/{orderId}/refunds']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/admin/refunds/{refundId}/approve']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/admin/refunds/{refundId}/reject']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/admin/refunds/{refundId}']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/admin/refunds']).toBeDefined();
    expect(swaggerRes.body.paths['/api/v1/orders/{orderId}/refunds']).toBeDefined();
    expect(
      swaggerRes.body.paths['/api/v1/admin/orders/{orderId}/refunds'].post.responses['500'],
    ).toBeDefined();
    expect(
      swaggerRes.body.paths['/api/v1/admin/refunds/{refundId}/approve'].post.responses['503'],
    ).toBeDefined();
    expect(
      swaggerRes.body.paths['/api/v1/orders/{orderId}/refunds'].get.responses['401'],
    ).toBeDefined();
  });

  it('enforces comprehensive authentication and authorization matrix across all 6 refund endpoints', async () => {
    const missingRefundId = randomUUID();
    const invalidSignatureToken = `${mainAdminToken.slice(0, -4)}zzzz`;

    const adminRoutes: Array<{
      method: 'post' | 'get';
      path: string;
      body?: Record<string, unknown>;
    }> = [
      {
        method: 'post',
        path: `/api/v1/admin/orders/${capturedOrderId}/refunds`,
        body: { amountPaise: 1000, reason: 'Auth test' },
      },
      {
        method: 'post',
        path: `/api/v1/admin/refunds/${missingRefundId}/approve`,
        body: { reason: 'Auth test approve' },
      },
      {
        method: 'post',
        path: `/api/v1/admin/refunds/${missingRefundId}/reject`,
        body: { reason: 'Auth test reject' },
      },
      {
        method: 'get',
        path: `/api/v1/admin/refunds/${missingRefundId}`,
      },
      {
        method: 'get',
        path: '/api/v1/admin/refunds',
      },
    ];

    for (const route of adminRoutes) {
      const sendReq = (headers: Record<string, string>) => {
        const req = request(app.getHttpServer())[route.method](route.path);
        for (const [k, v] of Object.entries(headers)) {
          req.set(k, v);
        }
        return route.body ? req.send(route.body) : req;
      };

      // Authorization header missing -> 401 AUTHENTICATION_REQUIRED
      const resNoAuth = await sendReq({});
      expectStandardErrorEnvelope(resNoAuth, 401, REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED);

      // Bearer token missing -> 401 AUTHENTICATION_REQUIRED
      const resEmptyBearer = await sendReq({ Authorization: 'Bearer   ' });
      expectStandardErrorEnvelope(resEmptyBearer, 401, REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED);

      // Malformed Bearer token -> 401 AUTHENTICATION_INVALID
      const resMalformed = await sendReq({ Authorization: 'Bearer not-a-valid-token' });
      expectStandardErrorEnvelope(resMalformed, 401, REFUND_ERROR_CODES.AUTHENTICATION_INVALID);

      // Invalid signature -> 401 AUTHENTICATION_INVALID
      const resBadSig = await sendReq({ Authorization: `Bearer ${invalidSignatureToken}` });
      expectStandardErrorEnvelope(resBadSig, 401, REFUND_ERROR_CODES.AUTHENTICATION_INVALID);

      // Expired token -> 401 AUTHENTICATION_EXPIRED
      const resExpired = await sendReq({ Authorization: `Bearer ${expiredStaffToken}` });
      expectStandardErrorEnvelope(resExpired, 401, REFUND_ERROR_CODES.AUTHENTICATION_EXPIRED);

      // Revoked/suspended user token -> 401 AUTHENTICATION_INVALID
      const resSuspended = await sendReq({ Authorization: `Bearer ${suspendedStaffToken}` });
      expectStandardErrorEnvelope(resSuspended, 401, REFUND_ERROR_CODES.AUTHENTICATION_INVALID);

      // Guest token used as bearer -> 401 AUTHENTICATION_INVALID
      const resGuestAsBearer = await sendReq({ Authorization: `Bearer ${guestToken}` });
      expectStandardErrorEnvelope(resGuestAsBearer, 401, REFUND_ERROR_CODES.AUTHENTICATION_INVALID);

      // Valid customer token against admin route -> 403 REFUND_PERMISSION_DENIED
      const resCustomer = await sendReq({ Authorization: `Bearer ${customerAToken}` });
      expectStandardErrorEnvelope(resCustomer, 403, REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED);

      // Valid guest token against admin route -> 403 REFUND_PERMISSION_DENIED
      const resGuest = await sendReq({ 'x-guest-order-token': guestToken });
      expectStandardErrorEnvelope(resGuest, 403, REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED);

      // Staff without required permission -> 403 REFUND_PERMISSION_DENIED
      const resPlainStaff = await sendReq({ Authorization: `Bearer ${plainStaffToken}` });
      expectStandardErrorEnvelope(resPlainStaff, 403, REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED);
    }

    // Customer endpoint (#6) auth matrix
    const custPath = `/api/v1/orders/${capturedOrderId}/refunds`;
    const cNoAuth = await request(app.getHttpServer()).get(custPath);
    expectStandardErrorEnvelope(cNoAuth, 401, REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED);

    const cEmptyBearer = await request(app.getHttpServer())
      .get(custPath)
      .set('Authorization', 'Bearer ');
    expectStandardErrorEnvelope(cEmptyBearer, 401, REFUND_ERROR_CODES.AUTHENTICATION_REQUIRED);

    const cMalformed = await request(app.getHttpServer())
      .get(custPath)
      .set('Authorization', 'Bearer malformed');
    expectStandardErrorEnvelope(cMalformed, 401, REFUND_ERROR_CODES.AUTHENTICATION_INVALID);

    const cExpired = await request(app.getHttpServer())
      .get(custPath)
      .set('Authorization', `Bearer ${expiredCustomerToken}`);
    expectStandardErrorEnvelope(cExpired, 401, REFUND_ERROR_CODES.AUTHENTICATION_EXPIRED);

    const cBadGuestToken = await request(app.getHttpServer())
      .get(`/api/v1/orders/${guestOrderId}/refunds`)
      .set('x-guest-order-token', 'bad.guesttoken');
    expectStandardErrorEnvelope(
      cBadGuestToken,
      401,
      REFUND_ERROR_CODES.GUEST_ORDER_VERIFICATION_INVALID,
    );

    const cUnverifiedGuest = await request(app.getHttpServer())
      .get(`/api/v1/orders/${unverifiedGuestOrderId}/refunds`)
      .set('x-guest-order-token', unverifiedGuestToken);
    expectStandardErrorEnvelope(
      cUnverifiedGuest,
      401,
      REFUND_ERROR_CODES.GUEST_ORDER_VERIFICATION_INVALID,
    );

    const cExpiredGuest = await request(app.getHttpServer())
      .get(`/api/v1/orders/${guestOrderId}/refunds`)
      .set('x-guest-order-token', expiredGuestToken);
    expectStandardErrorEnvelope(cExpiredGuest, 401, REFUND_ERROR_CODES.AUTHENTICATION_EXPIRED);

    // Verified guest trying to access another order -> 404 REFUND_ORDER_NOT_FOUND
    const cGuestWrongOrder = await request(app.getHttpServer())
      .get(`/api/v1/orders/${capturedOrderId}/refunds`)
      .set('x-guest-order-token', guestToken);
    expectStandardErrorEnvelope(cGuestWrongOrder, 404, REFUND_ERROR_CODES.REFUND_ORDER_NOT_FOUND);

    // Invalid orderId on GET /orders/:orderId/refunds -> 400 REFUND_QUERY_INVALID
    const cBadOrderId = await request(app.getHttpServer())
      .get('/api/v1/orders/not-a-uuid/refunds')
      .set('Authorization', `Bearer ${customerAToken}`);
    expectStandardErrorEnvelope(cBadOrderId, 400, REFUND_ERROR_CODES.REFUND_QUERY_INVALID);
  });

  it('enforces duplicate approval, already-approved rejection, query filters, and release-on-reject balance rules', async () => {
    // Create a refund on dupApproveOrderId (50000)
    const created = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${dupApproveOrderId}/refunds`)
      .set('Authorization', `Bearer ${creatorStaffToken}`)
      .set('Idempotency-Key', `dup-app-${Date.now()}`)
      .send({ amountPaise: 50000, reason: 'Duplicate approval check' })
      .expect(201);

    // Pause worker temporarily so refund stays in APPROVED state while we test duplicate approval & reject
    await refundWorker.pause();
    try {
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${created.body.id}/approve`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({ reason: 'First approval reason' })
        .expect(202);

      // Same admin & same reason -> 409 REFUND_APPROVAL_DUPLICATE
      const dupApprove = await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${created.body.id}/approve`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({ reason: 'First approval reason' });
      expectStandardErrorEnvelope(dupApprove, 409, REFUND_ERROR_CODES.REFUND_APPROVAL_DUPLICATE);

      // Different reason while already APPROVED -> 409 REFUND_ALREADY_APPROVED
      const alreadyApproved = await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${created.body.id}/approve`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({ reason: 'Second different approval reason' });
      expectStandardErrorEnvelope(alreadyApproved, 409, REFUND_ERROR_CODES.REFUND_ALREADY_APPROVED);

      // Rejecting an already APPROVED refund -> 409 REFUND_ALREADY_APPROVED
      const rejectApproved = await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${created.body.id}/reject`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({ reason: 'Trying to reject approved refund' });
      expectStandardErrorEnvelope(rejectApproved, 409, REFUND_ERROR_CODES.REFUND_ALREADY_APPROVED);
    } finally {
      refundWorker.resume();
    }

    await waitForRefundProcessed(created.body.id);

    // Verify additional listAdminRefunds query validation cases -> 400 REFUND_QUERY_INVALID
    const badStatus = await request(app.getHttpServer())
      .get('/api/v1/admin/refunds?status=UNKNOWN_STATUS')
      .set('Authorization', `Bearer ${readerStaffToken}`);
    expectStandardErrorEnvelope(badStatus, 400, REFUND_ERROR_CODES.REFUND_QUERY_INVALID);

    const badOrderFilter = await request(app.getHttpServer())
      .get('/api/v1/admin/refunds?orderId=bad-uuid')
      .set('Authorization', `Bearer ${readerStaffToken}`);
    expectStandardErrorEnvelope(badOrderFilter, 400, REFUND_ERROR_CODES.REFUND_QUERY_INVALID);

    const badDateFmt = await request(app.getHttpServer())
      .get('/api/v1/admin/refunds?fromDate=not-a-date')
      .set('Authorization', `Bearer ${readerStaffToken}`);
    expectStandardErrorEnvelope(badDateFmt, 400, REFUND_ERROR_CODES.REFUND_QUERY_INVALID);

    // Empty list returns 200 OK with empty items (never 404)
    const emptyList = await request(app.getHttpServer())
      .get(`/api/v1/admin/refunds?orderId=${randomUUID()}`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(emptyList.body.items).toEqual([]);
    expect(emptyList.body.pagination.total).toBe(0);
  });
});
