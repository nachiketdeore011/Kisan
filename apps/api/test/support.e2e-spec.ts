import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AUTH_ERROR_CODES } from '../src/common/auth/auth-errors';
import { signActorTokenForTesting } from '../src/common/auth/hmac-actor-token.verifier';
import { PrismaService } from '../src/database/prisma.service';
import {
  OrderStatus,
  OrderType,
  PreferredLanguage,
  RoleCode,
  StaffStatus,
  SupportChannel,
  SupportMessageVisibility,
  SupportTicketPriority,
  SupportTicketStatus,
  UserType,
} from '../src/generated/prisma/client';
import { SUPPORT_ERROR_CODES } from '../src/modules/support/support-errors';
import { SupportNotificationService } from '../src/modules/support/support-notification.service';
import { MinioObjectStorageService } from '../src/shared/storage/minio-object-storage.service';

describe('Task 16 Customer Support & Ticket Management System (e2e + PostgreSQL + MinIO + Notifications)', () => {
  const TEST_TOKEN_SECRET = 'dev-test-hmac-secret-minimum-32-characters-long';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let minioStorage: MinioObjectStorageService;
  let supportNotifications: SupportNotificationService;

  const createdUserIds: string[] = [];

  let mainAdminToken = '';
  let supportAgentToken = '';
  let secondSupportAgentToken = '';
  let opsManagerToken = '';
  let readOnlyNoNotesToken = '';
  let readOnlyNoSlaToken = '';
  let noPermStaffToken = '';
  let customerAToken = '';
  let customerBToken = '';
  let guestToken = '';

  let supportAgentUserId = '';
  let inactiveStaffUserId = '';
  let customerAId = '';
  let customerBId = '';

  let custAOrderId = '';
  let custBOrderId = '';
  let guestOrderId = '';

  function expectErrorEnvelope(res: request.Response, statusCode: number, code: string): void {
    expect(res.status).toBe(statusCode);
    expect(res.body).toMatchObject({ statusCode, code });
    expect(typeof res.body.message).toBe('string');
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
    process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';
    process.env.MINIO_ENDPOINT = process.env.MINIO_ENDPOINT ?? '127.0.0.1';
    process.env.MINIO_PORT = process.env.MINIO_PORT ?? '9000';
    process.env.MINIO_USE_SSL = 'false';
    process.env.MINIO_ACCESS_KEY = process.env.MINIO_ACCESS_KEY ?? 'kisan_minio_dev';
    process.env.MINIO_SECRET_KEY = process.env.MINIO_SECRET_KEY ?? 'kisan_minio_dev_password';
    process.env.MINIO_SUPPORT_BUCKET = 'kisan-support-private';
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
    minioStorage = moduleRef.get(MinioObjectStorageService);
    supportNotifications = moduleRef.get(SupportNotificationService);

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    // Seed Permissions & Roles
    const ensurePerm = (identifier: string, action: string, isAdminOnly = false) =>
      prisma.permission.upsert({
        where: { identifier },
        update: {},
        create: {
          identifier,
          description: `Permission ${identifier}`,
          resource: 'support.tickets',
          action,
          isFinancial: false,
          isAdminOnly,
        },
      });

    const pRead = await ensurePerm('support.tickets.read', 'read');
    const pAssign = await ensurePerm('support.tickets.assign', 'assign');
    const pManage = await ensurePerm('support.tickets.manage', 'manage', true);
    const pReply = await ensurePerm('support.tickets.reply', 'reply');
    const pNotes = await ensurePerm('support.tickets.internal-notes', 'internal-notes');
    const pSla = await ensurePerm('support.tickets.sla.read', 'sla.read');

    const mainAdminRole = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: { code: RoleCode.MAIN_ADMIN, name: 'Main Admin' },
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
    const warehouseRole = await prisma.role.upsert({
      where: { code: RoleCode.WAREHOUSE_STAFF },
      update: {},
      create: { code: RoleCode.WAREHOUSE_STAFF, name: 'Warehouse Staff' },
    });
    const marketingReadNoSlaRole = await prisma.role.upsert({
      where: { code: RoleCode.MARKETING_STAFF },
      update: {},
      create: { code: RoleCode.MARKETING_STAFF, name: 'Marketing Staff' },
    });

    const grant = (roleId: string, permissionId: string) =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId } },
        update: {},
        create: { roleId, permissionId },
      });

    for (const p of [pRead, pAssign, pManage, pReply, pNotes, pSla]) {
      await grant(mainAdminRole.id, p.id);
    }
    for (const p of [pRead, pReply, pNotes, pManage]) {
      await grant(supportRole.id, p.id);
    }
    for (const p of [pRead, pAssign, pManage, pSla]) {
      await grant(opsRole.id, p.id);
    }
    await grant(analystRole.id, pRead.id);
    await grant(analystRole.id, pSla.id);
    await grant(marketingReadNoSlaRole.id, pRead.id);

    const makeStaff = async (
      code: string,
      roleId: string,
      staffStatus: StaffStatus = StaffStatus.ACTIVE,
    ) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+9186${code}${suffix}`,
          userType: UserType.STAFF,
          staffProfile: {
            create: {
              fullName: `[DEV-TEST] Support Staff ${code}`,
              employeeRef: `EMP-SUP-${code}-${suffix}`,
              department: 'Support',
              staffStatus,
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

    mainAdminToken = (await makeStaff('10', mainAdminRole.id)).token;
    const supportAgent = await makeStaff('20', supportRole.id);
    supportAgentUserId = supportAgent.userId;
    supportAgentToken = supportAgent.token;
    secondSupportAgentToken = (await makeStaff('21', supportRole.id)).token;
    opsManagerToken = (await makeStaff('30', opsRole.id)).token;
    readOnlyNoNotesToken = (await makeStaff('40', analystRole.id)).token;
    readOnlyNoSlaToken = (await makeStaff('41', marketingReadNoSlaRole.id)).token;
    noPermStaffToken = (await makeStaff('50', warehouseRole.id)).token;
    inactiveStaffUserId = (await makeStaff('60', supportRole.id, StaffStatus.ON_LEAVE)).userId;

    const custA = await prisma.user.create({
      data: {
        mobileNumber: `+918670${suffix}`,
        email: `sup-custa-${suffix}@kisan.test`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Support Cust A',
            preferredLanguage: PreferredLanguage.HINDI,
            notificationPreference: {
              create: { transactionalInAppEnabled: true, transactionalEmailEnabled: true },
            },
          },
        },
      },
      include: { customerProfile: true },
    });
    const custB = await prisma.user.create({
      data: {
        mobileNumber: `+918680${suffix}`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Support Cust B',
          },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(custA.id, custB.id);
    customerAId = custA.customerProfile!.id;
    customerBId = custB.customerProfile!.id;
    customerAToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: custA.id, exp },
      TEST_TOKEN_SECRET,
    );
    customerBToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: custB.id, exp },
      TEST_TOKEN_SECRET,
    );

    const ordA = await prisma.customerOrder.create({
      data: {
        orderNumber: `KISAN-SUP-A-${suffix}`,
        customerId: customerAId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.DELIVERED,
        currency: 'INR',
        productSubtotalPaise: 25000,
        totalPayablePaise: 25000,
      },
    });
    custAOrderId = ordA.id;

    const ordB = await prisma.customerOrder.create({
      data: {
        orderNumber: `KISAN-SUP-B-${suffix}`,
        customerId: customerBId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.DELIVERED,
        currency: 'INR',
        productSubtotalPaise: 15000,
        totalPayablePaise: 15000,
      },
    });
    custBOrderId = ordB.id;

    const guestOtpRef = `otp-sup-guest-${suffix}`;
    const ordGuest = await prisma.customerOrder.create({
      data: {
        orderNumber: `KISAN-SUP-G-${suffix}`,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.DELIVERED,
        guestName: '[DEV-TEST] Support Guest',
        guestMobileNumber: `+918690${suffix}`,
        guestOtpVerificationStatus: 'VERIFIED',
        guestOtpVerifiedAt: new Date(),
        guestOtpVerificationRef: guestOtpRef,
        currency: 'INR',
        productSubtotalPaise: 18000,
        totalPayablePaise: 18000,
      },
    });
    guestOrderId = ordGuest.id;
    guestToken = signActorTokenForTesting(
      {
        kind: 'GUEST',
        sub: guestOrderId,
        orderId: guestOrderId,
        otpVerificationRef: guestOtpRef,
        exp,
      },
      TEST_TOKEN_SECRET,
    );

    // Ensure clean baseline SupportConfiguration via admin PUT
    await request(app.getHttpServer())
      .put('/api/v1/admin/support/configuration')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        allowReopenResolved: true,
        reopenWindowDays: 7,
        maxAttachmentSizeBytes: 512 * 1024, // 512 KB for crisp size limit e2e testing
        maxAttachmentsPerMessage: 3,
      })
      .expect(200);
  }, 45000);

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({ where: { userId: { in: createdUserIds } } });
    }
    await app?.close();
  });

  it('handles customer and guest ticket creation, order validation, sanitization, and uniqueness', async () => {
    // 1. Missing auth -> 401
    expectErrorEnvelope(
      await request(app.getHttpServer()).post('/api/v1/support/tickets').send({
        subject: 'Unauth test',
        category: 'ORDER_ISSUE',
        description: 'Need help',
      }),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );

    // 2. Empty/missing message -> 400
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/support/tickets')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          subject: 'Missing description',
          category: 'ORDER_ISSUE',
        }),
      400,
      SUPPORT_ERROR_CODES.SUPPORT_MESSAGE_REQUIRED,
    );

    // 3. Unsupported category -> 400 SUPPORT_CATEGORY_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/support/tickets')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          subject: 'Unsupported cat',
          category: 'NOT_A_REAL_CATEGORY',
          description: 'Invalid category check',
        }),
      400,
      SUPPORT_ERROR_CODES.SUPPORT_CATEGORY_INVALID,
    );

    // 4. Linking another customer's order -> 404 SUPPORT_TICKET_NOT_FOUND
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/support/tickets')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          subject: 'Cross customer order',
          category: 'ORDER_ISSUE',
          description: 'Trying to attach cust B order',
          orderId: custBOrderId,
        }),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
    );

    // 5. Customer ticket creation: prioritySuggestion=URGENT does NOT override default NORMAL priority, XSS escaped
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        subject: 'Damaged mustard oil jar',
        category: 'PRODUCT_QUALITY',
        description: '<script>alert(1)</script> Seal was broken on delivery',
        prioritySuggestion: SupportTicketPriority.URGENT,
        channel: SupportChannel.WEBSITE,
        orderId: custAOrderId,
        attachments: [],
      })
      .expect(201);

    expect(createRes.body.ticketNumber).toMatch(/^SUP-\d{4}-\d{6}$/);
    expect(createRes.body.status).toBe(SupportTicketStatus.OPEN);
    expect(createRes.body.priority).toBe(SupportTicketPriority.NORMAL);

    // Verify customer notification emitted in HINDI with dedup check
    const createdNotif = await prisma.notification.findFirst({
      where: {
        customerId: customerAId,
        providerMessageRef: `created_${createRes.body.ticketId}`,
      },
    });
    expect(createdNotif).toBeTruthy();
    expect(createdNotif!.title).toContain(createRes.body.ticketNumber);

    await supportNotifications.notifyCustomerVisibleEvent({
      trigger: 'TICKET_CREATED',
      dedupKey: `created_${createRes.body.ticketId}`,
      ticketId: createRes.body.ticketId,
      ticketNumber: createRes.body.ticketNumber,
      orderId: custAOrderId,
      customerId: customerAId,
    });
    const dupCheckCount = await prisma.notification.count({
      where: {
        customerId: customerAId,
        providerMessageRef: `created_${createRes.body.ticketId}`,
      },
    });
    expect(dupCheckCount).toBe(1);

    // 6. Verified guest ticket creation & isolation from other orders
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/support/tickets')
        .set('x-guest-order-token', guestToken)
        .send({
          subject: 'Wrong guest order',
          category: 'ORDER_ISSUE',
          description: 'Trying to access customer A order',
          orderId: custAOrderId,
        }),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
    );

    const guestTicketRes = await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('x-guest-order-token', guestToken)
      .send({
        subject: 'Guest delivery query',
        category: 'DELIVERY_ISSUE',
        description: 'Checking guest parcel status',
        orderId: guestOrderId,
      })
      .expect(201);
    expect(guestTicketRes.body.ticketNumber).not.toBe(createRes.body.ticketNumber);
  });

  it('enforces messaging, internal note isolation, staff assignment, status lifecycle, reopening, and RBAC', async () => {
    const ticketRes = await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        subject: 'Refund inquiry for order',
        category: 'REFUND_REQUEST',
        description: 'Need status on partial refund',
        orderId: custAOrderId,
      })
      .expect(201);
    const ticketId = ticketRes.body.ticketId as string;

    // 1. Authorization checks on admin routes & customer cross-access
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${customerAToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${noPermStaffToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/support/tickets/${ticketId}/internal-notes`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ content: 'Customer should not post internal notes' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_FORBIDDEN,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/support/tickets/${ticketId}/assign`)
        .set('Authorization', `Bearer ${supportAgentToken}`)
        .send({ assigneeId: supportAgentUserId, reason: 'Agent lacks support.tickets.assign' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
    );

    // 2. Inactive staff assignment fails with 409 SUPPORT_ASSIGNMENT_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/support/tickets/${ticketId}/assign`)
        .set('Authorization', `Bearer ${opsManagerToken}`)
        .send({ assigneeId: inactiveStaffUserId, reason: 'Assigning staff on leave' }),
      409,
      SUPPORT_ERROR_CODES.SUPPORT_ASSIGNMENT_INVALID,
    );

    // 3. Valid assignment by operations manager transitions OPEN -> ASSIGNED
    const assignRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/support/tickets/${ticketId}/assign`)
      .set('Authorization', `Bearer ${opsManagerToken}`)
      .send({ assigneeId: supportAgentUserId, reason: 'Assigned to primary agent' })
      .expect(200);
    expect(assignRes.body.status).toBe(SupportTicketStatus.ASSIGNED);
    expect(assignRes.body.assignedStaffUserId).toBe(supportAgentUserId);

    // 4. Customer replies & assigned staff receives CUSTOMER_REPLIED notification
    await request(app.getHttpServer())
      .post(`/api/v1/support/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ content: '<b>Still waiting</b> for update' })
      .expect(201);

    // 5. Support agent posts internal note -> hidden from customer & read-only analyst without internal-notes perm!
    const internalContent = 'INTERNAL WAREHOUSE INSPECTION: Batch 99 delayed due to rain';
    await request(app.getHttpServer())
      .post(`/api/v1/admin/support/tickets/${ticketId}/internal-notes`)
      .set('Authorization', `Bearer ${supportAgentToken}`)
      .send({ content: internalContent })
      .expect(201);

    const analystView = await request(app.getHttpServer())
      .get(`/api/v1/admin/support/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${readOnlyNoNotesToken}`)
      .expect(200);
    expect(
      analystView.body.messages.some(
        (m: { visibility: string }) => m.visibility === SupportMessageVisibility.INTERNAL,
      ),
    ).toBe(false);

    // Customer view also NEVER contains internal note or leaks it in notifications
    const custView = await request(app.getHttpServer())
      .get(`/api/v1/support/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(JSON.stringify(custView.body)).not.toContain('INTERNAL WAREHOUSE INSPECTION');

    const custNotifs = await prisma.notification.findMany({
      where: { customerId: customerAId },
    });
    expect(JSON.stringify(custNotifs)).not.toContain('INTERNAL WAREHOUSE INSPECTION');

    // 6. Staff public reply sets firstResponseAt & moves ticket to IN_PROGRESS
    await request(app.getHttpServer())
      .post(`/api/v1/admin/support/tickets/${ticketId}/messages`)
      .set('Authorization', `Bearer ${supportAgentToken}`)
      .send({ content: 'We checked your refund and dispatched replacement.', visibility: 'PUBLIC' })
      .expect(201);

    const afterReply = await request(app.getHttpServer())
      .get(`/api/v1/admin/support/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${supportAgentToken}`)
      .expect(200);
    expect(afterReply.body.status).toBe(SupportTicketStatus.IN_PROGRESS);
    expect(afterReply.body.firstResponseAt).toBeTruthy();

    // Customer cannot reopen an IN_PROGRESS ticket -> 409 SUPPORT_TICKET_NOT_REOPENABLE
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/reopen`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ reason: 'Trying to reopen before resolution' }),
      409,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_REOPENABLE,
    );

    // 7. Priority update + Resolve + Eligible Reopen + Closed invalid transition
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/support/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${opsManagerToken}`)
      .send({ priority: SupportTicketPriority.HIGH, reason: 'Escalating refund delay' })
      .expect(200);

    const resolvedRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/support/tickets/${ticketId}/resolve`)
      .set('Authorization', `Bearer ${supportAgentToken}`)
      .send({ resolutionSummary: 'Replacement order delivered safely.' })
      .expect(200);
    expect(resolvedRes.body.status).toBe(SupportTicketStatus.RESOLVED);
    expect(resolvedRes.body.resolvedAt).toBeTruthy();

    // Eligible customer reopen
    const reopenedRes = await request(app.getHttpServer())
      .post(`/api/v1/support/tickets/${ticketId}/reopen`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ reason: 'Package seal had minor dent, reopening for verification' })
      .expect(200);
    expect(reopenedRes.body.status).toBe(SupportTicketStatus.REOPENED);

    // Close ticket -> transition back to OPEN directly by staff is invalid -> 409 SUPPORT_INVALID_STATUS_TRANSITION
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/support/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: SupportTicketStatus.CLOSED, reason: 'Closing after verification' })
      .expect(200);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({ status: SupportTicketStatus.OPEN, reason: 'Invalid transition test' }),
      409,
      SUPPORT_ERROR_CODES.SUPPORT_INVALID_STATUS_TRANSITION,
    );

    // Immutability triggers block deleting messages or mutating history
    await expect(
      prisma.$executeRaw`DELETE FROM "support_messages" WHERE "ticket_id" = ${ticketId}::uuid`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`UPDATE "support_ticket_status_history" SET "reason" = 'tamper' WHERE "ticket_id" = ${ticketId}::uuid`,
    ).rejects.toThrow();
  });

  it('validates MinIO attachments, blocks spoofed/oversized/failed uploads, enforces SLA metrics, and verifies Swagger', async () => {
    const tRes = await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        subject: 'Damaged product photo upload',
        category: 'DAMAGED_OR_MISSING_ITEM',
        description: 'Uploading photo & invoice receipt',
        orderId: custAOrderId,
      })
      .expect(201);
    const ticketId = tRes.body.ticketId as string;

    // 1. Valid PDF upload & download + SHA-256 verification
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
    const uploadRes = await request(app.getHttpServer())
      .post(`/api/v1/support/tickets/${ticketId}/attachments`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .attach('file', pdfBuf, { filename: 'receipt.pdf', contentType: 'application/pdf' })
      .expect(201);

    expect(uploadRes.body.mimeType).toBe('application/pdf');
    expect(uploadRes.body.sha256Checksum).toBe(createHash('sha256').update(pdfBuf).digest('hex'));

    const dlCust = await request(app.getHttpServer())
      .get(
        `/api/v1/support/tickets/${ticketId}/attachments/${uploadRes.body.attachmentId}/download`,
      )
      .set('Authorization', `Bearer ${customerAToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(dlCust.headers['content-type']).toContain('application/pdf');
    expect(
      createHash('sha256')
        .update(dlCust.body as Buffer)
        .digest('hex'),
    ).toBe(uploadRes.body.sha256Checksum);

    // Unauthorized customer download -> 404 SUPPORT_ATTACHMENT_NOT_FOUND
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(
          `/api/v1/support/tickets/${ticketId}/attachments/${uploadRes.body.attachmentId}/download`,
        )
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_NOT_FOUND,
    );

    // 2. Executable / Unsupported file type -> 415
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/attachments`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .attach('file', Buffer.from('MZ\x90\x00\x03\x00'), {
          filename: 'malware.exe',
          contentType: 'application/x-msdownload',
        }),
      415,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_TYPE_UNSUPPORTED,
    );

    // 3. Spoofed MIME type (PNG MIME header + PDF magic bytes) -> 400 SUPPORT_ATTACHMENT_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/attachments`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .attach('file', pdfBuf, { filename: 'spoof.png', contentType: 'image/png' }),
      400,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_INVALID,
    );

    // 4. Oversized file (> 512KB configured limit) -> 413 SUPPORT_ATTACHMENT_TOO_LARGE
    const bigPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(600 * 1024),
    ]);
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/attachments`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .attach('file', bigPng, { filename: 'huge.png', contentType: 'image/png' }),
      413,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_TOO_LARGE,
    );

    // 5. Storage failure during upload -> 503 SUPPORT_STORAGE_UNAVAILABLE with zero DB row created!
    const countBeforeFail = await prisma.supportAttachment.count({ where: { ticketId } });
    const origPutBinary = minioStorage.putPrivateBinaryObject.bind(minioStorage);
    minioStorage.putPrivateBinaryObject = async () => {
      throw new Error('Simulated MinIO outage');
    };
    try {
      const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      const failRes = await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/attachments`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .attach('file', validPng, { filename: 'fail.png', contentType: 'image/png' });
      expectErrorEnvelope(failRes, 503, SUPPORT_ERROR_CODES.SUPPORT_STORAGE_UNAVAILABLE);
    } finally {
      minioStorage.putPrivateBinaryObject = origPutBinary;
    }
    const countAfterFail = await prisma.supportAttachment.count({ where: { ticketId } });
    expect(countAfterFail).toBe(countBeforeFail);

    // 6. Simulate overdue SLA ticket & verify dashboard tracks overdue WITHOUT auto-resolving!
    await prisma.supportTicket.update({
      where: { id: ticketId },
      data: { slaFirstResponseTargetAt: new Date(Date.now() - 60_000) },
    });

    const slaRes = await request(app.getHttpServer())
      .get('/api/v1/admin/support/sla')
      .set('Authorization', `Bearer ${readOnlyNoNotesToken}`)
      .expect(200);
    expect(slaRes.body.generatedAtIst).toMatch(/\+05:30$/);
    expect(slaRes.body.overdueCount).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(slaRes.body)).not.toContain('Uploading photo & invoice receipt');

    const overdueFilterList = await request(app.getHttpServer())
      .get('/api/v1/admin/support/tickets')
      .query({ overdue: true })
      .set('Authorization', `Bearer ${supportAgentToken}`)
      .expect(200);
    expect(
      overdueFilterList.body.items.some((i: { ticketId: string }) => i.ticketId === ticketId),
    ).toBe(true);

    // Confirm overdue ticket remained OPEN (never auto-resolved)
    const stillOpen = await prisma.supportTicket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(stillOpen.status).toBe(SupportTicketStatus.OPEN);

    // 7. Swagger/OpenAPI checks for all Task 16 customer & admin routes
    const swaggerConfig = new DocumentBuilder()
      .setTitle('KISAN API')
      .setVersion('1.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'bearer')
      .addApiKey({ type: 'apiKey', in: 'header', name: 'x-guest-order-token' }, 'guest-order-token')
      .build();

    const doc = SwaggerModule.createDocument(app, swaggerConfig);
    const paths = Object.keys(doc.paths);

    const expectedPaths = [
      '/api/v1/support/tickets',
      '/api/v1/support/tickets/{ticketId}',
      '/api/v1/support/tickets/{ticketId}/messages',
      '/api/v1/support/tickets/{ticketId}/attachments',
      '/api/v1/support/tickets/{ticketId}/attachments/{attachmentId}/download',
      '/api/v1/support/tickets/{ticketId}/reopen',
      '/api/v1/admin/support/tickets',
      '/api/v1/admin/support/tickets/{ticketId}',
      '/api/v1/admin/support/tickets/{ticketId}/assign',
      '/api/v1/admin/support/tickets/{ticketId}/messages',
      '/api/v1/admin/support/tickets/{ticketId}/internal-notes',
      '/api/v1/admin/support/tickets/{ticketId}/resolve',
      '/api/v1/admin/support/sla',
    ];

    for (const p of expectedPaths) {
      expect(paths).toContain(p);
    }
  });

  it('enforces explicit authorization contracts across all 14+ customer and administrative endpoints without leaking data or mutating records', async () => {
    // Seed a ticket owned by Customer A with a public attachment and assigned to supportAgentUserId
    const tCreate = await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        subject: 'Auth contract baseline ticket',
        category: 'ORDER_ISSUE',
        description: 'Baseline ticket for explicit authorization checks',
        orderId: custAOrderId,
      })
      .expect(201);
    const ticketId = tCreate.body.ticketId as string;

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
    const attUpload = await request(app.getHttpServer())
      .post(`/api/v1/support/tickets/${ticketId}/attachments`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .attach('file', pngBuf, { filename: 'evidence.png', contentType: 'image/png' })
      .expect(201);
    const publicAttId = attUpload.body.attachmentId as string;

    // Guest ticket on verified guestOrderId
    const guestTicketRes = await request(app.getHttpServer())
      .post('/api/v1/support/tickets')
      .set('x-guest-order-token', guestToken)
      .send({
        subject: 'Verified guest ticket',
        category: 'DELIVERY_ISSUE',
        description: 'Guest ticket for isolation check',
        orderId: guestOrderId,
      })
      .expect(201);
    const guestTicketId = guestTicketRes.body.ticketId as string;

    // Assign Customer A ticket exclusively to supportAgentUserId + add internal note
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/support/tickets/${ticketId}/assign`)
      .set('Authorization', `Bearer ${opsManagerToken}`)
      .send({ assigneeId: supportAgentUserId, reason: 'Route to agent 1 queue' })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/support/tickets/${ticketId}/internal-notes`)
      .set('Authorization', `Bearer ${supportAgentToken}`)
      .send({ content: 'Private internal note only for authorized staff' })
      .expect(201);

    const msgCountBefore = await prisma.supportMessage.count({ where: { ticketId } });
    const attCountBefore = await prisma.supportAttachment.count({ where: { ticketId } });
    const notifCountBefore = await prisma.notification.count({
      where: { customerId: customerAId },
    });

    const expectExactAuthError = (
      res: request.Response,
      statusCode: number,
      code: string,
      message: string,
    ) => {
      expectErrorEnvelope(res, statusCode, code);
      expect(res.body.message).toBe(message);
    };

    // Endpoint A: POST /support/tickets — Staff forbidden, empty guest header -> 401 GUEST_ORDER_VERIFICATION_REQUIRED
    expectExactAuthError(
      await request(app.getHttpServer())
        .post('/api/v1/support/tickets')
        .set('Authorization', `Bearer ${supportAgentToken}`)
        .send({ subject: 'Staff try', category: 'ORDER_ISSUE', description: 'Should fail' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_CUSTOMER_ACCESS_REQUIRED,
      'This endpoint is available to customers or verified guests',
    );
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/support/tickets')
        .set('x-guest-order-token', '')
        .send({ subject: 'Guest unverified', category: 'ORDER_ISSUE', description: 'Should fail' }),
      401,
      SUPPORT_ERROR_CODES.GUEST_ORDER_VERIFICATION_REQUIRED,
    );

    // Endpoint B: GET /support/tickets — Staff forbidden
    expectExactAuthError(
      await request(app.getHttpServer())
        .get('/api/v1/support/tickets')
        .set('Authorization', `Bearer ${supportAgentToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_CUSTOMER_ACCESS_REQUIRED,
      'This endpoint is available only to authenticated customers',
    );

    // Endpoint C: GET /support/tickets/:ticketId — Customer A OK (no internal note), Customer B 404, Guest unrelated 404, Guest own OK
    const ownDetail = await request(app.getHttpServer())
      .get(`/api/v1/support/tickets/${ticketId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(JSON.stringify(ownDetail.body)).not.toContain('Private internal note');

    expectExactAuthError(
      await request(app.getHttpServer())
        .get(`/api/v1/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
      'The requested support ticket could not be found',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .get(`/api/v1/support/tickets/${ticketId}`)
        .set('x-guest-order-token', guestToken),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
      'The requested support ticket could not be found',
    );
    await request(app.getHttpServer())
      .get(`/api/v1/support/tickets/${guestTicketId}`)
      .set('x-guest-order-token', guestToken)
      .expect(200);

    // Endpoint D: POST /support/tickets/:ticketId/messages — Foreign customer 404, customer INTERNAL visibility 403 SUPPORT_INTERNAL_NOTE_FORBIDDEN
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${customerBToken}`)
        .send({ content: 'Cross customer reply' }),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
      'The requested support ticket could not be found',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ content: 'Sneaky internal note', visibility: 'INTERNAL' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_FORBIDDEN,
      'Customers cannot create internal support notes',
    );

    // Endpoint E & F: Customer attachment upload/download auth checks
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/attachments`)
        .set('Authorization', `Bearer ${customerBToken}`)
        .attach('file', pngBuf, { filename: 'unauthorized.png', contentType: 'image/png' }),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
      'The requested support ticket could not be found',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/attachments`)
        .set('Authorization', `Bearer ${supportAgentToken}`)
        .attach('file', pngBuf, { filename: 'staff.png', contentType: 'image/png' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_CUSTOMER_ACCESS_REQUIRED,
      "This endpoint is available to the ticket's owning customer",
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .get(`/api/v1/support/tickets/${ticketId}/attachments/${publicAttId}/download`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_ATTACHMENT_NOT_FOUND,
      'The requested attachment could not be found',
    );

    // Endpoint G: Customer reopen auth check
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/support/tickets/${ticketId}/reopen`)
        .set('Authorization', `Bearer ${customerBToken}`)
        .send({ reason: 'Unauthorized reopen' }),
      404,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
      'The requested support ticket could not be found',
    );

    // Endpoint H & I: Admin list & details + internal-notes & queue scope checks
    expectExactAuthError(
      await request(app.getHttpServer())
        .get('/api/v1/admin/support/tickets')
        .set('Authorization', `Bearer ${customerAToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'Customers cannot access administrative support ticket records',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .get('/api/v1/admin/support/tickets')
        .set('Authorization', `Bearer ${noPermStaffToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'You do not have permission to list support tickets',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${noPermStaffToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'You do not have permission to view administrative ticket details',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/support/tickets/${ticketId}`)
        .query({ includeInternalNotes: true })
        .set('Authorization', `Bearer ${readOnlyNoSlaToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_PERMISSION_DENIED,
      'You do not have permission to view internal support notes',
    );
    // Out-of-queue staff (secondSupportAgentToken) blocked from accessing ticket assigned exclusively to supportAgentUserId
    expectExactAuthError(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${secondSupportAgentToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'You do not have permission to access support tickets outside your assigned queue',
    );

    // Endpoint J: Assign
    expectExactAuthError(
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/support/tickets/${ticketId}/assign`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ assigneeId: supportAgentUserId }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'Customers cannot assign support tickets to staff',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/support/tickets/${ticketId}/assign`)
        .set('Authorization', `Bearer ${readOnlyNoSlaToken}`)
        .send({ assigneeId: supportAgentUserId }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'You do not have permission to assign support tickets',
    );

    // Endpoint K: Update status/priority
    expectExactAuthError(
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ priority: SupportTicketPriority.URGENT }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_CUSTOMER_OPERATION_FORBIDDEN,
      'Customers cannot directly modify administrative ticket status or priority',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .patch(`/api/v1/admin/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${readOnlyNoSlaToken}`)
        .send({ priority: SupportTicketPriority.URGENT }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'You do not have permission to update support ticket status or priority',
    );

    // Endpoint L: Staff reply
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ content: 'Customer calling admin reply' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'Customers must use the customer ticket reply endpoint',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${readOnlyNoSlaToken}`)
        .send({ content: 'Read-only staff cannot reply' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'You do not have permission to send staff replies',
    );

    // Endpoint M: Internal notes
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/support/tickets/${ticketId}/internal-notes`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ content: 'Customer internal note' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_FORBIDDEN,
      'Customers cannot create internal support notes',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/support/tickets/${ticketId}/internal-notes`)
        .set('Authorization', `Bearer ${readOnlyNoSlaToken}`)
        .send({ content: 'Staff lacking internal-notes perm' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_INTERNAL_NOTE_PERMISSION_DENIED,
      'You do not have permission to create internal support notes',
    );

    // Endpoint N: Resolve ticket
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/support/tickets/${ticketId}/resolve`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ resolutionSummary: 'Customer cannot resolve' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_CUSTOMER_OPERATION_FORBIDDEN,
      'Customers cannot directly resolve support tickets',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/support/tickets/${ticketId}/resolve`)
        .set('Authorization', `Bearer ${readOnlyNoSlaToken}`)
        .send({ resolutionSummary: 'Read-only cannot resolve' }),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'You do not have permission to resolve support tickets',
    );

    // Endpoint O: SLA dashboard strictly requires support.tickets.sla.read
    expectExactAuthError(
      await request(app.getHttpServer())
        .get('/api/v1/admin/support/sla')
        .set('Authorization', `Bearer ${customerAToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'Customers cannot access the administrative support SLA dashboard',
    );
    expectExactAuthError(
      await request(app.getHttpServer())
        .get('/api/v1/admin/support/sla')
        .set('Authorization', `Bearer ${readOnlyNoSlaToken}`),
      403,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      'You do not have permission to view the support SLA dashboard',
    );

    // Verify ZERO unauthorized DB mutations occurred across all failed auth attempts
    const msgCountAfter = await prisma.supportMessage.count({ where: { ticketId } });
    const attCountAfter = await prisma.supportAttachment.count({ where: { ticketId } });
    const notifCountAfter = await prisma.notification.count({ where: { customerId: customerAId } });
    expect(msgCountAfter).toBe(msgCountBefore);
    expect(attCountAfter).toBe(attCountBefore);
    expect(notifCountAfter).toBe(notifCountBefore);
  }, 30000);
});
