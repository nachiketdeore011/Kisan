import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import {
  NOTIFICATION_DISPATCH_JOB,
  NOTIFICATION_QUEUE_NAME,
  NOTIFICATION_RETRY_JOB,
} from '@kisan/contracts';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AUTH_ERROR_CODES } from '../src/common/auth/auth-errors';
import { signActorTokenForTesting } from '../src/common/auth/hmac-actor-token.verifier';
import { PrismaService } from '../src/database/prisma.service';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  RoleCode,
  UserType,
} from '../src/generated/prisma/client';
import { NOTIFICATION_ERROR_CODES } from '../src/modules/notifications/notification-errors';
import { NotificationQueueService } from '../src/modules/notifications/notification.queue';
import { NotificationService } from '../src/modules/notifications/notification.service';

describe('Task 15 Notification Authorization & Preference Security (e2e + PostgreSQL + BullMQ)', () => {
  const TEST_TOKEN_SECRET = 'dev-test-hmac-secret-minimum-32-characters-long';
  const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let notificationService: NotificationService;
  let notificationQueue: NotificationQueueService;
  let notificationWorker: Worker;
  let workerRedis: Redis;

  const createdUserIds: string[] = [];

  let mainAdminRoleId = '';
  let opsRoleId = '';
  let notifReadPermId = '';
  let notifRetryPermId = '';

  let mainAdminToken = '';
  let opsManagerToken = '';
  let financeStaffToken = '';
  let supportStaffToken = '';
  let templateAdminToken = '';
  let customerAToken = '';
  let customerBToken = '';
  let customerEmptyToken = '';
  let guestToken = '';

  let customerAId = '';
  let customerAUserId = '';
  let customerBId = '';

  let custAOrderNotifId = '';
  let custASensitiveNotifId = '';
  let custAFailedNotifId = '';
  let custBNotifId = '';

  function expectErrorEnvelope(
    res: request.Response,
    statusCode: number,
    code: string,
    expectedMessage?: string,
  ): void {
    expect(res.status).toBe(statusCode);
    expect(res.body).toMatchObject({
      statusCode,
      code,
    });
    expect(typeof res.body.message).toBe('string');
    if (expectedMessage !== undefined) {
      expect(res.body.message).toBe(expectedMessage);
    }
    expect(Array.isArray(res.body.details)).toBe(true);
    expect(typeof res.body.requestId).toBe('string');
    expect(typeof res.body.timestamp).toBe('string');
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SWAGGER_ENABLED = 'true';
    process.env.CORS_ORIGINS = 'http://localhost:3000';
    process.env.AUTH_TOKEN_SECRET = TEST_TOKEN_SECRET;
    process.env.PAYMENT_PROVIDER = 'MOCK';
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
    notificationService = moduleRef.get(NotificationService);
    notificationQueue = moduleRef.get(NotificationQueueService);

    workerRedis = new Redis(REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
    notificationWorker = new Worker(
      NOTIFICATION_QUEUE_NAME,
      async (job) => {
        const data = job.data as { notificationId?: string; correlationId?: string };
        if (
          (job.name === NOTIFICATION_RETRY_JOB || job.name === NOTIFICATION_DISPATCH_JOB) &&
          data.notificationId
        ) {
          await notificationService.processNotificationDeliveryJob(
            data.notificationId,
            data.correlationId,
          );
        }
      },
      { connection: workerRedis, concurrency: 2 },
    );
    await notificationWorker.waitUntilReady();

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    const ensurePerm = async (
      identifier: string,
      resource: string,
      action: string,
      isAdminOnly = false,
    ) =>
      prisma.permission.upsert({
        where: { identifier },
        update: {},
        create: {
          identifier,
          description: `Permission ${identifier}`,
          resource,
          action,
          isFinancial: false,
          isAdminOnly,
        },
      });

    const pRead = await ensurePerm('notifications.read', 'notifications', 'read');
    const pRetry = await ensurePerm('notifications.retry', 'notifications', 'retry', true);
    const pTplRead = await ensurePerm(
      'notifications.templates.read',
      'notifications.templates',
      'read',
    );
    const pTplManage = await ensurePerm(
      'notifications.templates.manage',
      'notifications.templates',
      'manage',
      true,
    );
    notifReadPermId = pRead.id;
    notifRetryPermId = pRetry.id;

    const mainAdminRole = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: { code: RoleCode.MAIN_ADMIN, name: 'Main Admin' },
    });
    mainAdminRoleId = mainAdminRole.id;

    const opsRole = await prisma.role.upsert({
      where: { code: RoleCode.OPERATIONS_MANAGER },
      update: {},
      create: { code: RoleCode.OPERATIONS_MANAGER, name: 'Operations Manager' },
    });
    opsRoleId = opsRole.id;

    const supportRole = await prisma.role.upsert({
      where: { code: RoleCode.CUSTOMER_SUPPORT },
      update: {},
      create: { code: RoleCode.CUSTOMER_SUPPORT, name: 'Customer Support' },
    });

    const financeDeptRole = await prisma.role.upsert({
      where: { code: RoleCode.INVENTORY_MANAGER },
      update: {},
      create: { code: RoleCode.INVENTORY_MANAGER, name: 'Inventory Manager' },
    });

    const marketingRole = await prisma.role.upsert({
      where: { code: RoleCode.MARKETING_STAFF },
      update: {},
      create: { code: RoleCode.MARKETING_STAFF, name: 'Marketing Staff' },
    });

    const grant = async (roleId: string, permissionId: string) =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId } },
        update: {},
        create: { roleId, permissionId },
      });

    await grant(mainAdminRole.id, pRead.id);
    await grant(mainAdminRole.id, pRetry.id);
    await grant(opsRole.id, pRetry.id);
    await grant(opsRole.id, pRead.id);
    await grant(marketingRole.id, pTplRead.id);
    await grant(marketingRole.id, pTplManage.id);

    const makeStaff = async (code: string, roleId: string, department: string) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+9187${code}${suffix}`,
          userType: UserType.STAFF,
          staffProfile: {
            create: {
              fullName: `[DEV-TEST] Notif Staff ${code}`,
              employeeRef: `EMP-NOTIF-${code}-${suffix}`,
              department,
            },
          },
          userRoles: { create: { roleId } },
        },
      });
      createdUserIds.push(u.id);
      return {
        userId: u.id,
        token: signActorTokenForTesting({ kind: 'STAFF', sub: u.id, exp }, TEST_TOKEN_SECRET),
      };
    };

    const admin = await makeStaff('11', mainAdminRole.id, 'Executive');
    mainAdminToken = admin.token;
    opsManagerToken = (await makeStaff('22', opsRole.id, 'Operations')).token;
    financeStaffToken = (await makeStaff('33', financeDeptRole.id, 'Finance')).token;
    supportStaffToken = (await makeStaff('44', supportRole.id, 'Customer Support')).token;
    templateAdminToken = (await makeStaff('55', marketingRole.id, 'Communications')).token;

    const custA = await prisma.user.create({
      data: {
        mobileNumber: `+918766${suffix}`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Notif Cust A',
            notificationPreference: {
              create: {
                transactionalInAppEnabled: true,
                transactionalSmsEnabled: true,
                transactionalEmailEnabled: true,
                marketingConsentGranted: false,
              },
            },
          },
        },
      },
      include: { customerProfile: true },
    });
    const custB = await prisma.user.create({
      data: {
        mobileNumber: `+918777${suffix}`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Notif Cust B',
            notificationPreference: {
              create: {
                transactionalInAppEnabled: true,
                marketingConsentGranted: false,
              },
            },
          },
        },
      },
      include: { customerProfile: true },
    });
    const custEmpty = await prisma.user.create({
      data: {
        mobileNumber: `+918788${suffix}`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Notif Cust Empty',
          },
        },
      },
      include: { customerProfile: true },
    });

    createdUserIds.push(custA.id, custB.id, custEmpty.id);
    customerAId = custA.customerProfile!.id;
    customerAUserId = custA.id;
    customerBId = custB.customerProfile!.id;

    customerAToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: custA.id, exp },
      TEST_TOKEN_SECRET,
    );
    customerBToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: custB.id, exp },
      TEST_TOKEN_SECRET,
    );
    customerEmptyToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: custEmpty.id, exp },
      TEST_TOKEN_SECRET,
    );

    const guestOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `KISAN-NOTIF-GUEST-${suffix}`,
        orderType: 'DAILY',
        orderStatus: 'CONFIRMED',
        guestName: '[DEV-TEST] Notif Guest',
        guestMobileNumber: `+918799${suffix}`,
        guestOtpVerificationStatus: 'VERIFIED',
        guestOtpVerifiedAt: new Date(),
        guestOtpVerificationRef: `otp-notif-${suffix}`,
        productSubtotalPaise: 10000,
        totalPayablePaise: 10000,
      },
    });
    guestToken = signActorTokenForTesting(
      {
        kind: 'GUEST',
        sub: guestOrder.id,
        orderId: guestOrder.id,
        otpVerificationRef: `otp-notif-${suffix}`,
        exp,
      },
      TEST_TOKEN_SECRET,
    );

    const nOrder = await prisma.notification.create({
      data: {
        customerId: customerAId,
        userId: customerAUserId,
        channel: NotificationChannel.IN_APP,
        category: NotificationCategory.TRANSACTIONAL_ORDER,
        recipientMasked: '+9187****66',
        title: 'Order Dispatched',
        customerSafeMessage: 'Your fresh harvest order is on the way.',
        containsSensitiveData: false,
        deliveryStatus: NotificationDeliveryStatus.DELIVERED,
        providerName: 'MOCK_IN_APP',
        sentAt: new Date(),
        deliveredAt: new Date(),
      },
    });
    custAOrderNotifId = nOrder.id;

    const nSensitive = await prisma.notification.create({
      data: {
        customerId: customerAId,
        userId: customerAUserId,
        channel: NotificationChannel.SMS,
        category: NotificationCategory.TRANSACTIONAL_SECURITY,
        recipientMasked: '+9187****66',
        title: 'Login Verification Alert',
        customerSafeMessage: 'Verification code OTP 918273 sent to your mobile',
        containsSensitiveData: true,
        deliveryStatus: NotificationDeliveryStatus.DELIVERED,
        providerName: 'MOCK_SMS',
        providerMetadataRedacted: {
          gatewayRef: 'gw-123',
          apiKey: 'should-be-masked-secret-value',
          otp: '918273',
        },
        sentAt: new Date(),
        deliveredAt: new Date(),
      },
    });
    custASensitiveNotifId = nSensitive.id;

    const nFailed = await prisma.notification.create({
      data: {
        customerId: customerAId,
        userId: customerAUserId,
        channel: NotificationChannel.EMAIL,
        category: NotificationCategory.TRANSACTIONAL_PAYMENT,
        recipientMasked: 'c***@kisan.test',
        title: 'Payment Receipt Email',
        customerSafeMessage: 'Receipt for your payment could not be delivered transiently.',
        containsSensitiveData: false,
        deliveryStatus: NotificationDeliveryStatus.FAILED,
        safeErrorCode: 'SMTP_TEMP_UNAVAILABLE',
        safeErrorMessage: 'Upstream mail server timed out',
        providerName: 'MOCK_EMAIL',
        failedAt: new Date(),
      },
    });
    custAFailedNotifId = nFailed.id;

    const nCustB = await prisma.notification.create({
      data: {
        customerId: customerBId,
        userId: custB.id,
        channel: NotificationChannel.IN_APP,
        category: NotificationCategory.TRANSACTIONAL_ORDER,
        recipientMasked: '+9187****77',
        title: 'Cust B Order Confirmed',
        customerSafeMessage: 'Customer B confidential order details.',
        deliveryStatus: NotificationDeliveryStatus.DELIVERED,
        sentAt: new Date(),
        deliveredAt: new Date(),
      },
    });
    custBNotifId = nCustB.id;
  }, 45000);

  afterAll(async () => {
    await notificationWorker?.close();
    workerRedis?.disconnect();
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({ where: { userId: { in: createdUserIds } } });
    }
    await app?.close();
  });

  it('distinguishes 401 authentication errors and enforces customer vs staff/guest isolation on Endpoints A–E', async () => {
    const expiredToken = signActorTokenForTesting(
      { sub: customerAUserId, kind: 'CUSTOMER', exp: Math.floor(Date.now() / 1000) - 60 },
      TEST_TOKEN_SECRET,
    );

    // 1. 401 checks
    expectErrorEnvelope(
      await request(app.getHttpServer()).get('/api/v1/me/notification-preferences'),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/me/notifications')
        .set('Authorization', 'Bearer bad.jwt.token'),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_INVALID,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/admin/notifications')
        .set('Authorization', `Bearer ${expiredToken}`),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_EXPIRED,
    );

    // 2. Endpoint A: GET /me/notification-preferences
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/me/notification-preferences')
        .set('Authorization', `Bearer ${financeStaffToken}`),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      'This endpoint is available only to authenticated customers',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/me/notification-preferences')
        .set('Authorization', `Bearer ${supportStaffToken}`),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      'This endpoint is available only to authenticated customers',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/me/notification-preferences')
        .query({ customerId: customerBId })
        .set('Authorization', `Bearer ${customerAToken}`),
      404,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PREFERENCES_NOT_FOUND,
      'Notification preferences could not be found',
    );

    const ownPrefRes = await request(app.getHttpServer())
      .get('/api/v1/me/notification-preferences')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(ownPrefRes.body.customerId).toBe(customerAId);
    expect(ownPrefRes.body.securityAlertsMandatory).toBe(true);

    // Customer B reading Customer B's own preferences succeeds while Customer A's notification is hidden (404)
    const custBPrefRes = await request(app.getHttpServer())
      .get('/api/v1/me/notification-preferences')
      .set('Authorization', `Bearer ${customerBToken}`)
      .expect(200);
    expect(custBPrefRes.body.customerId).toBe(customerBId);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/me/notifications/${custAOrderNotifId}`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
      'The requested notification could not be found',
    );

    // 3. Endpoint B: PATCH /me/notification-preferences
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch('/api/v1/me/notification-preferences')
        .set('Authorization', `Bearer ${supportStaffToken}`)
        .send({ marketingConsentGranted: true }),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      'Staff accounts cannot modify customer notification preferences through this endpoint',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch('/api/v1/me/notification-preferences')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ customerId: customerBId, marketingConsentGranted: true }),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      'You can modify only your own notification preferences',
    );

    // Disallowed marketing consent update (disallowed consentSource + locked flag check) -> no DB mutation!
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch('/api/v1/me/notification-preferences')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          marketingConsentGranted: true,
          consentSource: 'ADMIN_SILENT_OVERRIDE',
        }),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_CONSENT_UPDATE_DENIED,
      'The requested consent change cannot be applied to this account',
    );

    const prefAfterDenied = await prisma.notificationPreference.findUniqueOrThrow({
      where: { customerId: customerAId },
    });
    expect(prefAfterDenied.marketingConsentGranted).toBe(false);

    // Authorized marketing consent update records user, timestamp, source & ConsentRecord
    const prefUpdated = await request(app.getHttpServer())
      .patch('/api/v1/me/notification-preferences')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        marketingConsentGranted: true,
        marketingEmailEnabled: true,
        consentSource: 'CUSTOMER_PREFERENCE_CENTER',
      })
      .expect(200);
    expect(prefUpdated.body.marketingConsentGranted).toBe(true);
    expect(prefUpdated.body.marketingEmailEnabled).toBe(true);
    expect(prefUpdated.body.lastConsentSource).toBe('CUSTOMER_PREFERENCE_CENTER');

    const consentLog = await prisma.consentRecord.findFirst({
      where: { userId: customerAUserId, consentType: 'MARKETING_COMMUNICATIONS' },
      orderBy: { recordedAt: 'desc' },
    });
    expect(consentLog?.status).toBe('GRANTED');

    // 4. Endpoint C: GET /me/notifications
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/me/notifications')
        .set('Authorization', `Bearer ${supportStaffToken}`),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      'Staff accounts cannot access customer notification history through this endpoint',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/me/notifications')
        .set('Authorization', `Bearer ${financeStaffToken}`),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      'Staff accounts cannot access customer notification history through this endpoint',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/me/notifications')
        .query({ recipientId: customerBId })
        .set('Authorization', `Bearer ${customerAToken}`),
      404,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
      'The requested notifications could not be found',
    );

    // Empty customer list returns 200 with [], not 404
    const emptyList = await request(app.getHttpServer())
      .get('/api/v1/me/notifications')
      .set('Authorization', `Bearer ${customerEmptyToken}`)
      .expect(200);
    expect(emptyList.body.items).toEqual([]);

    const ownList = await request(app.getHttpServer())
      .get('/api/v1/me/notifications')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(ownList.body.items.length).toBeGreaterThanOrEqual(3);
    const sensitiveItem = ownList.body.items.find(
      (n: { notificationId: string }) => n.notificationId === custASensitiveNotifId,
    );
    expect(sensitiveItem.message).not.toContain('918273');

    // 5. Endpoint D: GET /me/notifications/:id
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/me/notifications/${custAOrderNotifId}`)
        .set('Authorization', `Bearer ${mainAdminToken}`),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      "This endpoint is available only to the notification's owning customer",
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/me/notifications/${custBNotifId}`)
        .set('Authorization', `Bearer ${customerAToken}`),
      404,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
      'The requested notification could not be found',
    );

    // 6. Endpoint E: PATCH /me/notifications/:id/read
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch(`/api/v1/me/notifications/${custAOrderNotifId}/read`)
        .set('Authorization', `Bearer ${supportStaffToken}`),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      'Staff accounts cannot modify customer notification read status through this endpoint',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch(`/api/v1/me/notifications/${custBNotifId}/read`)
        .set('Authorization', `Bearer ${customerAToken}`),
      404,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
      'The requested notification could not be found',
    );

    const custBUnmodified = await prisma.notification.findUniqueOrThrow({
      where: { id: custBNotifId },
    });
    expect(custBUnmodified.isRead).toBe(false);

    // Guest denied on customer notification history
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/me/notifications')
        .set('x-guest-order-token', guestToken),
      403,
      NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      'Guest accounts cannot access customer notification history through this endpoint',
    );

    // Own notification marked read idempotently without changing deliveryStatus
    const readRes = await request(app.getHttpServer())
      .patch(`/api/v1/me/notifications/${custAOrderNotifId}/read`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(readRes.body.isRead).toBe(true);
    expect(readRes.body.deliveryStatus).toBe(NotificationDeliveryStatus.DELIVERED);

    const readReplay = await request(app.getHttpServer())
      .patch(`/api/v1/me/notifications/${custAOrderNotifId}/read`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(readReplay.body.isRead).toBe(true);
    expect(readReplay.body.deliveryStatus).toBe(NotificationDeliveryStatus.DELIVERED);
  });

  it('enforces explicit DB permissions on admin inspection, listing, retries (no unauthorized job), and templates', async () => {
    let enqueueCallCount = 0;
    const originalEnqueueRetry = notificationQueue.enqueueRetryNotification.bind(notificationQueue);
    notificationQueue.enqueueRetryNotification = async (data) => {
      enqueueCallCount += 1;
      return originalEnqueueRetry(data);
    };
    try {
      // 1. Endpoint F: GET /admin/notifications/:id (Customer, Guest, Staff without notifications.read)
      expectErrorEnvelope(
        await request(app.getHttpServer())
          .get(`/api/v1/admin/notifications/${custASensitiveNotifId}`)
          .set('Authorization', `Bearer ${customerAToken}`),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Customers cannot access administrative notification records',
      );

      expectErrorEnvelope(
        await request(app.getHttpServer())
          .get(`/api/v1/admin/notifications/${custASensitiveNotifId}`)
          .set('x-guest-order-token', guestToken),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot access administrative notification records',
      );

      expectErrorEnvelope(
        await request(app.getHttpServer())
          .get(`/api/v1/admin/notifications/${custASensitiveNotifId}`)
          .set('Authorization', `Bearer ${supportStaffToken}`),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You do not have permission to inspect notification records',
      );

      // 2. Endpoint H: GET /admin/notifications
      expectErrorEnvelope(
        await request(app.getHttpServer())
          .get('/api/v1/admin/notifications')
          .set('Authorization', `Bearer ${customerAToken}`),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Customers cannot access the administrative notification list',
      );

      expectErrorEnvelope(
        await request(app.getHttpServer())
          .get('/api/v1/admin/notifications')
          .set('x-guest-order-token', guestToken),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot access the administrative notification list',
      );

      expectErrorEnvelope(
        await request(app.getHttpServer())
          .get('/api/v1/admin/notifications')
          .set('Authorization', `Bearer ${supportStaffToken}`),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You do not have permission to list administrative notifications',
      );

      // MAIN_ADMIN with notifications.read inspects sensitive notification -> content & API keys redacted!
      const adminInspect = await request(app.getHttpServer())
        .get(`/api/v1/admin/notifications/${custASensitiveNotifId}`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .expect(200);
      expect(adminInspect.body.safeContentSummary).toBe('[REDACTED SENSITIVE CONTENT]');
      expect(adminInspect.body.providerMetadataRedacted).toEqual({
        gatewayRef: 'gw-123',
        apiKey: '[REDACTED]',
        otp: '[REDACTED]',
      });

      // Revoking notifications.read from MAIN_ADMIN blocks MAIN_ADMIN dynamically (no role-name bypass!)
      await prisma.rolePermission.delete({
        where: { roleId_permissionId: { roleId: mainAdminRoleId, permissionId: notifReadPermId } },
      });
      try {
        expectErrorEnvelope(
          await request(app.getHttpServer())
            .get(`/api/v1/admin/notifications/${custASensitiveNotifId}`)
            .set('Authorization', `Bearer ${mainAdminToken}`),
          403,
          NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
          'You do not have permission to inspect notification records',
        );
      } finally {
        await prisma.rolePermission.create({
          data: { roleId: mainAdminRoleId, permissionId: notifReadPermId },
        });
      }

      // 3. Endpoint G: POST /admin/notifications/:id/retry
      expectErrorEnvelope(
        await request(app.getHttpServer())
          .post(`/api/v1/admin/notifications/${custAFailedNotifId}/retry`)
          .set('Authorization', `Bearer ${customerAToken}`)
          .send({ reason: 'Customer retry attempt' }),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Customers cannot retry administrative notifications',
      );

      expectErrorEnvelope(
        await request(app.getHttpServer())
          .post(`/api/v1/admin/notifications/${custAFailedNotifId}/retry`)
          .set('x-guest-order-token', guestToken)
          .send({ reason: 'Guest retry attempt' }),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot retry notifications',
      );

      // OPERATIONS_MANAGER WITHOUT notifications.retry -> denied AND never enqueues job!
      await prisma.rolePermission.delete({
        where: { roleId_permissionId: { roleId: opsRoleId, permissionId: notifRetryPermId } },
      });
      try {
        expectErrorEnvelope(
          await request(app.getHttpServer())
            .post(`/api/v1/admin/notifications/${custAFailedNotifId}/retry`)
            .set('Authorization', `Bearer ${opsManagerToken}`)
            .send({ reason: 'Ops manager without permission' }),
          403,
          NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
          'You do not have permission to retry failed notifications',
        );
        expect(enqueueCallCount).toBe(0);

        const beforeRetry = await prisma.notification.findUniqueOrThrow({
          where: { id: custAFailedNotifId },
        });
        expect(beforeRetry.retryCount).toBe(0);
        expect(beforeRetry.deliveryStatus).toBe(NotificationDeliveryStatus.FAILED);
      } finally {
        await prisma.rolePermission.create({
          data: { roleId: opsRoleId, permissionId: notifRetryPermId },
        });
      }

      // OPERATIONS_MANAGER WITH notifications.retry succeeds, writes audit log, and BullMQ delivers
      const retryRes = await request(app.getHttpServer())
        .post(`/api/v1/admin/notifications/${custAFailedNotifId}/retry`)
        .set('Authorization', `Bearer ${opsManagerToken}`)
        .send({ reason: 'Mail provider recovered; retry requested' })
        .expect(202);
      expect(retryRes.body.retryQueued).toBe(true);
      expect(retryRes.body.retryCount).toBe(1);
      expect(enqueueCallCount).toBe(1);

      const deadline = Date.now() + 8000;
      let finalStatus: NotificationDeliveryStatus = NotificationDeliveryStatus.QUEUED;
      while (Date.now() < deadline) {
        const current = await prisma.notification.findUniqueOrThrow({
          where: { id: custAFailedNotifId },
        });
        if (
          current.deliveryStatus === NotificationDeliveryStatus.ACCEPTED_BY_PROVIDER ||
          current.deliveryStatus === NotificationDeliveryStatus.SENT ||
          current.deliveryStatus === NotificationDeliveryStatus.DELIVERED
        ) {
          finalStatus = current.deliveryStatus;
          break;
        }
        await new Promise((r) => setTimeout(r, 80));
      }
      expect(finalStatus).toBe(NotificationDeliveryStatus.ACCEPTED_BY_PROVIDER);

      const retryAudit = await prisma.notificationAuditEvent.findFirst({
        where: {
          notificationId: custAFailedNotifId,
          eventType: 'NOTIFICATION_RETRY_REQUESTED',
        },
      });
      expect(retryAudit?.actorUserId).toBeTruthy();

      // Non-failed notification cannot be retried -> 409 NOTIFICATION_NOT_ELIGIBLE_FOR_RETRY
      expectErrorEnvelope(
        await request(app.getHttpServer())
          .post(`/api/v1/admin/notifications/${custAFailedNotifId}/retry`)
          .set('Authorization', `Bearer ${opsManagerToken}`)
          .send({ reason: 'Already delivered' }),
        409,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_ELIGIBLE_FOR_RETRY,
      );

      // 4. Template management permissions
      expectErrorEnvelope(
        await request(app.getHttpServer())
          .get('/api/v1/admin/notification-templates')
          .set('Authorization', `Bearer ${mainAdminToken}`),
        403,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
      );

      const tplSuffix = Date.now().toString().slice(-5);
      const createdTpl = await request(app.getHttpServer())
        .post('/api/v1/admin/notification-templates')
        .set('Authorization', `Bearer ${templateAdminToken}`)
        .send({
          code: `ORDER_CONF_${tplSuffix}`,
          name: 'Order Confirmed Alert',
          channel: NotificationChannel.EMAIL,
          category: NotificationCategory.TRANSACTIONAL_ORDER,
          titleTemplate: 'Your order is confirmed',
          bodyTemplate: 'Thank you for ordering fresh produce.',
        })
        .expect(201);
      expect(createdTpl.body.code).toBe(`ORDER_CONF_${tplSuffix}`);
    } finally {
      notificationQueue.enqueueRetryNotification = originalEnqueueRetry;
    }
  }, 15000);

  it('documents all Task 15 notification endpoints and security error schemas in Swagger/OpenAPI', () => {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('KISAN API')
      .setVersion('1.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'bearer')
      .build();

    const doc = SwaggerModule.createDocument(app, swaggerConfig);
    const paths = Object.keys(doc.paths);

    const expectedPaths = [
      '/api/v1/me/notification-preferences',
      '/api/v1/me/notifications',
      '/api/v1/me/notifications/{notificationId}',
      '/api/v1/me/notifications/{notificationId}/read',
      '/api/v1/admin/notifications/{notificationId}',
      '/api/v1/admin/notifications/{notificationId}/retry',
      '/api/v1/admin/notifications',
      '/api/v1/admin/notification-templates',
    ];

    for (const expectedPath of expectedPaths) {
      expect(paths).toContain(expectedPath);
    }

    const custReadOp = doc.paths['/api/v1/me/notifications/{notificationId}/read']?.patch;
    expect(custReadOp?.responses?.['401']).toBeDefined();
    expect(custReadOp?.responses?.['403']).toBeDefined();
    expect(custReadOp?.responses?.['404']).toBeDefined();

    const adminRetryOp = doc.paths['/api/v1/admin/notifications/{notificationId}/retry']?.post;
    expect(adminRetryOp?.responses?.['401']).toBeDefined();
    expect(adminRetryOp?.responses?.['403']).toBeDefined();
    expect(adminRetryOp?.responses?.['404']).toBeDefined();
    expect(adminRetryOp?.responses?.['409']).toBeDefined();
  });
});
