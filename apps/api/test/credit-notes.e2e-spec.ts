import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import {
  CREDIT_NOTE_EVALUATE_REFUND_JOB,
  CREDIT_NOTE_GENERATE_PDF_JOB,
  CREDIT_NOTE_ISSUE_JOB,
  CREDIT_NOTE_QUEUE_NAME,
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
  BusinessType,
  BusinessVerificationStatus,
  CreditNoteDocumentStatus,
  CreditNoteStatus,
  CreditNoteType,
  DeliveryTaxPolicy,
  DiscountAllocationPolicy,
  FulfilmentType,
  GuestOtpVerificationStatus,
  InvoiceRoundingPolicy,
  OrderStatus,
  OrderType,
  PackageUnit,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
  RoleCode,
  TaxSupplyType,
  UserType,
} from '../src/generated/prisma/client';
import { CREDIT_NOTE_ERROR_CODES } from '../src/modules/credit-notes/credit-note-errors';
import { CreditNoteService } from '../src/modules/credit-notes/credit-note.service';
import { MinioObjectStorageService } from '../src/shared/storage/minio-object-storage.service';

describe('Task 14 GST Credit Note Management System (e2e + PostgreSQL + BullMQ + MinIO)', () => {
  const TEST_TOKEN_SECRET = 'dev-test-hmac-secret-minimum-32-characters-long';
  const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let creditNoteService: CreditNoteService;
  let minioStorage: MinioObjectStorageService;
  let creditNoteWorker: Worker;
  let workerRedis: Redis;

  let mainAdminUserId = '';
  let mainAdminRoleId = '';
  let cnApprovePermId = '';
  let cnIssuePermId = '';

  let mainAdminToken = '';
  let financeCreateOnlyToken = '';
  let opsManagerWithApproveIssueToken = '';
  let plainStaffToken = '';
  let readerStaffToken = '';
  let customerAToken = '';
  let customerBToken = '';
  let guestToken = '';

  let customerAId = '';
  let customerBId = '';
  let b2bGstin = '';
  const createdUserIds: string[] = [];

  // Order / Invoice / Refund fixtures
  let intraOrderId = '';
  let intraInvoiceId = '';
  let intraInvoiceLineId = '';
  let intraInvoiceDeliveryPaise = 0;
  let intraSucceededRefundId = '';
  let intraSecondRefundId = '';
  let intraPendingRefundId = '';

  let uninvoicedRefundId = '';

  let interB2bInvoiceId = '';
  let interB2bInvoiceLineId = '';
  let interB2bRefundId = '';

  let guestOrderId = '';
  let guestInvoiceLineId = '';
  let guestRefundId = '';

  let retryFailPdfOrderId = '';
  let retryFailPdfInvoiceLineId = '';
  let retryFailPdfRefundId = '';

  let autoIssueOrderId = '';
  let autoIssueInvoiceLineId = '';
  let autoIssueRefundId = '';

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

  async function issueOrderWithSucceededRefund(opts: {
    code: string;
    suffix: string;
    customerId: string | null;
    state: string;
    quantity: number;
    unitPricePaise: number;
    deliveryChargePaise?: number;
    refundAmountPaise: number;
    refundStatus?: RefundStatus;
    skipInvoice?: boolean;
    orderType?: OrderType;
    businessProfileId?: string;
    guestName?: string;
    guestMobile?: string;
    guestVerified?: boolean;
    guestOtpRef?: string;
    variantId: string;
    sku: string;
    productId: string;
    productName: string;
  }) {
    const subtotalPaise = opts.unitPricePaise * opts.quantity;
    const deliveryPaise = opts.deliveryChargePaise ?? 0;
    const totalPaise = subtotalPaise + deliveryPaise;

    const order = await prisma.customerOrder.create({
      data: {
        orderNumber: `KISAN-CN-${opts.code}-${opts.suffix}`,
        orderType: opts.orderType ?? OrderType.DAILY,
        orderStatus: OrderStatus.DISPATCHED,
        ...(opts.customerId ? { customer: { connect: { id: opts.customerId } } } : {}),
        guestName: opts.guestName ?? (opts.customerId ? null : '[DEV-TEST] CN Guest Buyer'),
        guestMobileNumber: opts.guestMobile ?? (opts.customerId ? null : '+919900002222'),
        guestOtpVerificationStatus: opts.guestVerified
          ? GuestOtpVerificationStatus.VERIFIED
          : GuestOtpVerificationStatus.NOT_REQUIRED,
        guestOtpVerificationRef:
          opts.guestOtpRef ?? (opts.guestVerified ? `otp-cn-${opts.code}-${opts.suffix}` : null),
        guestOtpVerifiedAt: opts.guestVerified ? new Date() : null,
        currency: 'INR',
        productSubtotalPaise: subtotalPaise,
        deliveryFeePaise: deliveryPaise,
        totalPayablePaise: totalPaise,
        confirmedAt: new Date(),
        items: {
          create: {
            productVariantId: opts.variantId,
            productNameSnapshot: opts.productName,
            variantNameSnapshot: '1kg',
            packageSizeSnapshot: '1000 g',
            skuSnapshot: opts.sku,
            unitSellingPricePaise: opts.unitPricePaise,
            quantity: opts.quantity,
            lineSubtotalPaise: subtotalPaise,
            finalLineTotalPaise: subtotalPaise,
            productSnapshot: { productId: opts.productId, sku: opts.sku },
          },
        },
        addressSnapshot: {
          create: {
            recipientName: opts.guestName ?? '[DEV-TEST] CN Buyer',
            mobileNumber: '+919900002222',
            addressLine1: '42 Harvest Lane',
            city: opts.state === 'Maharashtra' ? 'Pune' : 'Bengaluru',
            state: opts.state,
            pinCode: opts.state === 'Maharashtra' ? '411001' : '560001',
            country: 'IN',
          },
        },
        fulfilment: {
          create: {
            fulfilmentType: FulfilmentType.HOME_DELIVERY,
          },
        },
      },
    });

    const payment = await prisma.payment.create({
      data: {
        paymentReference: `PAY-CN-${opts.code}-${opts.suffix}`,
        idempotencyKey: `idem-pay-cn-${opts.code}-${opts.suffix}`,
        orderId: order.id,
        customerId: opts.customerId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
        status: PaymentStatus.CAPTURED,
        currency: 'INR',
        expectedAmountPaise: totalPaise,
        capturedAmountPaise: totalPaise,
        gatewayPaymentRef: `mock_txn_cn_${opts.code}_${opts.suffix}`,
        gatewayOrderRef: `mock_ord_cn_${opts.code}_${opts.suffix}`,
        completedAt: new Date(),
      },
    });

    let invoiceId = '';
    let invoiceLineId = '';
    if (!opts.skipInvoice) {
      const invRes = await request(app.getHttpServer())
        .post(`/api/v1/admin/orders/${order.id}/invoice/generate`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({})
        .expect(201);
      invoiceId = invRes.body.invoiceId;

      const invDetails = await prisma.invoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      invoiceLineId = invDetails.lines[0]!.id;
    }

    const refund = await prisma.refund.create({
      data: {
        refundReference: `RFND-CN-${opts.code}-${opts.suffix}`,
        idempotencyKey: `idem-rfnd-cn-${opts.code}-${opts.suffix}`,
        paymentId: payment.id,
        orderId: order.id,
        provider: PaymentProvider.MOCK,
        originalInvoiceId: invoiceId || null,
        status: opts.refundStatus ?? RefundStatus.PROCESSED,
        amountPaise: opts.refundAmountPaise,
        currency: 'INR',
        reason: `[DEV-TEST] Refund ${opts.code}`,
        createdByUserId: mainAdminUserId,
        completedAt:
          (opts.refundStatus ?? RefundStatus.PROCESSED) === RefundStatus.PROCESSED
            ? new Date()
            : null,
      },
    });

    return { orderId: order.id, invoiceId, invoiceLineId, refundId: refund.id, deliveryPaise };
  }

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SWAGGER_ENABLED = 'true';
    process.env.CORS_ORIGINS = 'http://localhost:3000';
    process.env.AUTH_TOKEN_SECRET = TEST_TOKEN_SECRET;
    process.env.PAYMENT_PROVIDER = 'MOCK';
    process.env.REDIS_URL = REDIS_URL;
    process.env.MINIO_ENDPOINT = process.env.MINIO_ENDPOINT ?? '127.0.0.1';
    process.env.MINIO_PORT = process.env.MINIO_PORT ?? '9000';
    process.env.MINIO_USE_SSL = 'false';
    process.env.MINIO_ACCESS_KEY = process.env.MINIO_ACCESS_KEY ?? 'kisan_minio_dev';
    process.env.MINIO_SECRET_KEY = process.env.MINIO_SECRET_KEY ?? 'kisan_minio_dev_password';
    process.env.MINIO_INVOICES_BUCKET = 'kisan-invoices-private';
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
    creditNoteService = moduleRef.get(CreditNoteService);
    minioStorage = moduleRef.get(MinioObjectStorageService);

    workerRedis = new Redis(REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
    creditNoteWorker = new Worker(
      CREDIT_NOTE_QUEUE_NAME,
      async (job) => {
        const data = job.data as {
          creditNoteId?: string;
          correlationId?: string;
          actorUserId?: string;
        };
        if (job.name === CREDIT_NOTE_ISSUE_JOB && data.creditNoteId) {
          await creditNoteService.processBackgroundIssuance(
            data.creditNoteId,
            data.correlationId,
            data.actorUserId,
          );
        } else if (job.name === CREDIT_NOTE_GENERATE_PDF_JOB && data.creditNoteId) {
          await creditNoteService.processCreditNoteDocumentGeneration(
            data.creditNoteId,
            data.correlationId,
          );
        } else if (job.name === CREDIT_NOTE_EVALUATE_REFUND_JOB) {
          // No-op in e2e worker test
        }
      },
      { connection: workerRedis, concurrency: 2 },
    );
    await creditNoteWorker.waitUntilReady();

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    // Seed Permissions & Roles in PostgreSQL
    const ensurePerm = async (
      identifier: string,
      resource: string,
      action: string,
      isAdminOnly = true,
    ) =>
      prisma.permission.upsert({
        where: { identifier },
        update: {},
        create: {
          identifier,
          description: `Permission ${identifier}`,
          resource,
          action,
          isFinancial: true,
          isAdminOnly,
        },
      });

    const invGenPerm = await ensurePerm('invoices.generate', 'invoices', 'generate');
    const invReadPerm = await ensurePerm('invoices.read', 'invoices', 'read');
    const cnCreatePerm = await ensurePerm('credit-notes.create', 'credit-notes', 'create', false);
    const cnReadPerm = await ensurePerm('credit-notes.read', 'credit-notes', 'read', false);
    const cnApprovePerm = await ensurePerm('credit-notes.approve', 'credit-notes', 'approve');
    const cnIssuePerm = await ensurePerm('credit-notes.issue', 'credit-notes', 'issue');
    cnApprovePermId = cnApprovePerm.id;
    cnIssuePermId = cnIssuePerm.id;

    const mainAdminRole = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: { code: RoleCode.MAIN_ADMIN, name: 'Main Admin' },
    });
    mainAdminRoleId = mainAdminRole.id;

    const supportRole = await prisma.role.upsert({
      where: { code: RoleCode.CUSTOMER_SUPPORT },
      update: {},
      create: { code: RoleCode.CUSTOMER_SUPPORT, name: 'Customer Support' },
    });
    const inventoryFinanceCreatorRole = await prisma.role.upsert({
      where: { code: RoleCode.INVENTORY_MANAGER },
      update: {},
      create: { code: RoleCode.INVENTORY_MANAGER, name: 'Inventory Manager' },
    });
    const analystRole = await prisma.role.upsert({
      where: { code: RoleCode.READ_ONLY_ANALYST },
      update: {},
      create: { code: RoleCode.READ_ONLY_ANALYST, name: 'Read Only Analyst' },
    });
    const opsRole = await prisma.role.upsert({
      where: { code: RoleCode.OPERATIONS_MANAGER },
      update: {},
      create: { code: RoleCode.OPERATIONS_MANAGER, name: 'Operations Manager' },
    });

    const grant = async (roleId: string, permissionId: string) =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId } },
        update: {},
        create: { roleId, permissionId },
      });

    for (const p of [
      invGenPerm,
      invReadPerm,
      cnCreatePerm,
      cnReadPerm,
      cnApprovePerm,
      cnIssuePerm,
    ]) {
      await grant(mainAdminRole.id, p.id);
    }
    await grant(inventoryFinanceCreatorRole.id, cnCreatePerm.id);
    await grant(inventoryFinanceCreatorRole.id, cnReadPerm.id);
    await grant(analystRole.id, cnReadPerm.id);
    await grant(opsRole.id, cnApprovePerm.id);
    await grant(opsRole.id, cnIssuePerm.id);
    await grant(opsRole.id, cnReadPerm.id);

    const makeStaff = async (code: string, roleId: string, department: string) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+9188${code}${suffix}`,
          userType: UserType.STAFF,
          staffProfile: {
            create: {
              fullName: `[DEV-TEST] CN Staff ${code}`,
              employeeRef: `EMP-CN-${code}-${suffix}`,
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

    const mainAdmin = await makeStaff('10', mainAdminRole.id, 'Executive');
    mainAdminUserId = mainAdmin.userId;
    mainAdminToken = mainAdmin.token;
    financeCreateOnlyToken = (await makeStaff('20', inventoryFinanceCreatorRole.id, 'Finance'))
      .token;
    opsManagerWithApproveIssueToken = (await makeStaff('30', opsRole.id, 'Operations')).token;
    plainStaffToken = (await makeStaff('40', supportRole.id, 'Support')).token;
    readerStaffToken = (await makeStaff('50', analystRole.id, 'Audit')).token;

    const custA = await prisma.user.create({
      data: {
        mobileNumber: `+918860${suffix}`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Ananya Patil',
          },
        },
      },
      include: { customerProfile: true },
    });
    const custB = await prisma.user.create({
      data: {
        mobileNumber: `+918870${suffix}`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Vikram Deshmukh',
          },
        },
      },
      include: { customerProfile: true },
    });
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

    // Ensure active CompanyTaxProfile with manual approval -> issue workflow first
    await prisma.companyTaxProfile.updateMany({
      where: { isActive: true },
      data: { isActive: false },
    });
    await request(app.getHttpServer())
      .put('/api/v1/admin/tax-configuration/company-profile')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        legalBusinessName: '[DEV-TEST] Kisan Farm Direct Pvt Ltd',
        gstin: '27AAACK1234F1Z5',
        registeredAddressLine1: 'Plot 7, Agro Industrial Estate',
        city: 'Pune',
        stateName: 'Maharashtra',
        stateCode: '27',
        pinCode: '411001',
        contactEmail: 'billing@kisan-test.local',
        contactPhone: '+91-20-00001234',
        invoiceSeries: 'INV',
        creditNoteSeries: 'CN',
        autoIssueCreditNotesOnApproved: false,
        financialYearStartMonth: 4,
        deliveryChargeTaxPolicy: DeliveryTaxPolicy.CONFIGURED_RATE,
        deliveryChargeHsnSacCode: '996812',
        deliveryChargeGstRateBps: 1800,
        discountAllocationPolicy: DiscountAllocationPolicy.EXISTING_ORDER_ALLOCATION,
        roundingPolicy: InvoiceRoundingPolicy.NONE,
        caReviewerReference: 'CA-REV-CN-TEST-001',
        invoiceTerms: '[DEV-TEST] Local integration test configuration only.',
      })
      .expect(200);

    // Business profile for B2B (Verified buyer in Karnataka)
    b2bGstin = `29AABCS${suffix.slice(-4)}B1Z1`;
    const businessProfile = await prisma.businessProfile.create({
      data: {
        customerId: customerBId,
        businessName: '[DEV-TEST] Sahyadri Agro Traders LLP',
        businessType: BusinessType.LLP,
        gstin: b2bGstin,
        businessAddressLine1: '18 APMC Yard',
        city: 'Bengaluru',
        state: 'Karnataka',
        pinCode: '560001',
        contactPersonName: 'Vikram Deshmukh',
        contactPhone: '+919900002222',
        verificationStatus: BusinessVerificationStatus.APPROVED,
        verifiedAt: new Date(),
        verifiedByUserId: mainAdminUserId,
      },
    });

    // Category, Product, Variant, and Verified HSN Classification (12% GST)
    const cat = await prisma.category.create({
      data: {
        name: `[DEV-TEST] CN Grains ${suffix}`,
        slug: `dev-cn-grains-${suffix}`,
      },
    });
    const millet = await prisma.product.create({
      data: {
        categoryId: cat.id,
        name: '[DEV-TEST] Organic Finger Millet Flour',
        slug: `dev-cn-ragi-${suffix}`,
        shortDescription: 'Stone milled millet flour',
        description: 'Stone milled millet flour',
        createdByUserId: mainAdminUserId,
        variants: {
          create: {
            sku: `DEV-RAGI-${suffix}`,
            variantName: '1kg',
            packageQuantity: 1000,
            packageUnit: PackageUnit.G,
            sellingPricePaise: 11200,
          },
        },
      },
      include: { variants: true },
    });
    const milletVariantId = millet.variants[0]!.id;

    await request(app.getHttpServer())
      .put(`/api/v1/admin/tax-configuration/products/${millet.id}/classification`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        hsnSacCode: '1102',
        taxRateBps: 1200,
        verifiedByCaReference: 'CA-HSN-CN-TEST-001',
      })
      .expect(200);

    // 1. Intra-state B2C order (qty 2 x 11200 + delivery 11800 = 34200 paise)
    const intra = await issueOrderWithSucceededRefund({
      code: 'INTRA',
      suffix,
      customerId: customerAId,
      state: 'Maharashtra',
      quantity: 2,
      unitPricePaise: 11200,
      deliveryChargePaise: 11800,
      refundAmountPaise: 22400,
      variantId: milletVariantId,
      sku: `DEV-RAGI-${suffix}`,
      productId: millet.id,
      productName: millet.name,
    });
    intraOrderId = intra.orderId;
    intraInvoiceId = intra.invoiceId;
    intraInvoiceLineId = intra.invoiceLineId;
    intraInvoiceDeliveryPaise = intra.deliveryPaise;
    intraSucceededRefundId = intra.refundId;

    const intraRefund2 = await prisma.refund.create({
      data: {
        refundReference: `RFND-CN-INTRA2-${suffix}`,
        idempotencyKey: `idem-rfnd-cn-intra2-${suffix}`,
        paymentId: (await prisma.payment.findFirstOrThrow({ where: { orderId: intraOrderId } })).id,
        orderId: intraOrderId,
        provider: PaymentProvider.MOCK,
        originalInvoiceId: intraInvoiceId,
        status: RefundStatus.PROCESSED,
        amountPaise: 11800,
        currency: 'INR',
        reason: '[DEV-TEST] Delivery fee refund',
        createdByUserId: mainAdminUserId,
        completedAt: new Date(),
      },
    });
    intraSecondRefundId = intraRefund2.id;

    const intraPendingRefund = await prisma.refund.create({
      data: {
        refundReference: `RFND-CN-PEND-${suffix}`,
        idempotencyKey: `idem-rfnd-cn-pend-${suffix}`,
        paymentId: (await prisma.payment.findFirstOrThrow({ where: { orderId: intraOrderId } })).id,
        orderId: intraOrderId,
        provider: PaymentProvider.MOCK,
        originalInvoiceId: intraInvoiceId,
        status: RefundStatus.PENDING_APPROVAL,
        amountPaise: 5000,
        currency: 'INR',
        reason: '[DEV-TEST] Unsettled refund',
        createdByUserId: mainAdminUserId,
      },
    });
    intraPendingRefundId = intraPendingRefund.id;

    // 2. Order without an issued invoice
    const uninv = await issueOrderWithSucceededRefund({
      code: 'NOINV',
      suffix,
      customerId: customerAId,
      state: 'Maharashtra',
      quantity: 1,
      unitPricePaise: 11200,
      refundAmountPaise: 11200,
      skipInvoice: true,
      variantId: milletVariantId,
      sku: `DEV-RAGI-${suffix}`,
      productId: millet.id,
      productName: millet.name,
    });
    uninvoicedRefundId = uninv.refundId;

    // 3. Inter-state B2B order (Karnataka, IGST 12%)
    const inter = await issueOrderWithSucceededRefund({
      code: 'B2B',
      suffix,
      customerId: customerBId,
      state: 'Karnataka',
      quantity: 2,
      unitPricePaise: 11200,
      refundAmountPaise: 11200,
      businessProfileId: businessProfile.id,
      variantId: milletVariantId,
      sku: `DEV-RAGI-${suffix}`,
      productId: millet.id,
      productName: millet.name,
    });
    interB2bInvoiceId = inter.invoiceId;
    interB2bInvoiceLineId = inter.invoiceLineId;
    interB2bRefundId = inter.refundId;

    // 4. Verified Guest order
    const guestOtpRef = `otp-cn-GUEST-${suffix}`;
    const guest = await issueOrderWithSucceededRefund({
      code: 'GUEST',
      suffix,
      customerId: null,
      state: 'Maharashtra',
      quantity: 1,
      unitPricePaise: 11200,
      refundAmountPaise: 11200,
      guestVerified: true,
      guestOtpRef,
      variantId: milletVariantId,
      sku: `DEV-RAGI-${suffix}`,
      productId: millet.id,
      productName: millet.name,
    });
    guestOrderId = guest.orderId;
    guestInvoiceLineId = guest.invoiceLineId;
    guestRefundId = guest.refundId;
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

    // 5. Retry-PDF failure fixture
    const retryFixture = await issueOrderWithSucceededRefund({
      code: 'RETRYPDF',
      suffix,
      customerId: customerAId,
      state: 'Maharashtra',
      quantity: 1,
      unitPricePaise: 11200,
      refundAmountPaise: 11200,
      variantId: milletVariantId,
      sku: `DEV-RAGI-${suffix}`,
      productId: millet.id,
      productName: millet.name,
    });
    retryFailPdfOrderId = retryFixture.orderId;
    retryFailPdfInvoiceLineId = retryFixture.invoiceLineId;
    retryFailPdfRefundId = retryFixture.refundId;

    // 6. Auto-issue via BullMQ worker fixture
    const autoFixture = await issueOrderWithSucceededRefund({
      code: 'AUTO',
      suffix,
      customerId: customerAId,
      state: 'Maharashtra',
      quantity: 1,
      unitPricePaise: 11200,
      refundAmountPaise: 11200,
      variantId: milletVariantId,
      sku: `DEV-RAGI-${suffix}`,
      productId: millet.id,
      productName: millet.name,
    });
    autoIssueOrderId = autoFixture.orderId;
    autoIssueInvoiceLineId = autoFixture.invoiceLineId;
    autoIssueRefundId = autoFixture.refundId;
  }, 45000);

  afterAll(async () => {
    await creditNoteWorker?.close();
    workerRedis?.disconnect();
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
    }
    await app?.close();
  });

  it('enforces exact authentication & explicit per-endpoint authorization errors across all 9 routes', async () => {
    const expiredToken = signActorTokenForTesting(
      {
        sub: mainAdminUserId,
        kind: 'STAFF',
        exp: Math.floor(Date.now() / 1000) - 60,
      },
      TEST_TOKEN_SECRET,
    );

    // 1. Auth errors: missing, invalid, expired, missing guest token, invalid guest token
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
        .send({ creditNoteType: CreditNoteType.GST, reason: 'Missing auth check' }),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/admin/credit-notes')
        .set('Authorization', 'Bearer malformed.token'),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_INVALID,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/admin/credit-notes')
        .set('Authorization', `Bearer ${expiredToken}`),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_EXPIRED,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${guestOrderId}/credit-notes`)
        .set('x-guest-order-token', ''),
      401,
      AUTH_ERROR_CODES.GUEST_ORDER_VERIFICATION_REQUIRED,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${guestOrderId}/credit-notes`)
        .set('x-guest-order-token', 'tampered-guest-token'),
      401,
      AUTH_ERROR_CODES.GUEST_ORDER_VERIFICATION_INVALID,
    );

    // 2. Endpoint A: Prepare credit note (authorized finance staff allowed; support/customer/guest denied)
    const preparePayload = {
      creditNoteType: CreditNoteType.GST,
      reason: 'Customer returned 1 unit sealed pack',
      allocations: [{ invoiceLineId: intraInvoiceLineId, creditedQuantity: 1 }],
    };

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
        .set('Authorization', `Bearer ${plainStaffToken}`)
        .send(preparePayload),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'You do not have permission to prepare credit notes',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send(preparePayload),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Customers cannot prepare administrative credit notes',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
        .set('x-guest-order-token', guestToken)
        .send(preparePayload),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Guest accounts cannot access administrative credit note operations',
    );

    // Staff WITH credit-notes.create (non-MAIN_ADMIN) prepares draft cleanly
    const draftRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
      .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
      .send(preparePayload)
      .expect(201);
    const cnId = draftRes.body.creditNoteId as string;

    // 3. Endpoint B, C, D: Approve / Reject / Issue (MAIN_ADMIN + DB permission required)
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/credit-notes/${cnId}/approve`)
        .set('Authorization', `Bearer ${opsManagerWithApproveIssueToken}`)
        .send({ reason: 'Non-admin approval attempt' }),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_MAIN_ADMIN_REQUIRED,
      'Only the main administrator can approve credit notes',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/credit-notes/${cnId}/approve`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ reason: 'Customer approval attempt' }),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Customers cannot approve credit notes',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/credit-notes/${cnId}/reject`)
        .set('Authorization', `Bearer ${opsManagerWithApproveIssueToken}`)
        .send({ reason: 'Non-admin rejection attempt' }),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_MAIN_ADMIN_REQUIRED,
      'Only the main administrator can reject credit notes',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/credit-notes/${cnId}/reject`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ reason: 'Customer rejection attempt' }),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Customers cannot reject administrative credit note requests',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/credit-notes/${cnId}/issue`)
        .set('Authorization', `Bearer ${opsManagerWithApproveIssueToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_MAIN_ADMIN_REQUIRED,
      'Only the main administrator can issue credit notes',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/credit-notes/${cnId}/issue`)
        .set('Authorization', `Bearer ${customerAToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Customers cannot issue credit notes',
    );

    // Temporarily revoke explicit DB permissions from MAIN_ADMIN to verify DB-backed permission enforcement
    await prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId: mainAdminRoleId, permissionId: cnApprovePermId } },
    });
    await prisma.rolePermission.delete({
      where: { roleId_permissionId: { roleId: mainAdminRoleId, permissionId: cnIssuePermId } },
    });
    try {
      expectErrorEnvelope(
        await request(app.getHttpServer())
          .post(`/api/v1/admin/credit-notes/${cnId}/approve`)
          .set('Authorization', `Bearer ${mainAdminToken}`)
          .send({ reason: 'Admin without permission' }),
        403,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'The required credit note approval permission is not assigned',
      );

      expectErrorEnvelope(
        await request(app.getHttpServer())
          .post(`/api/v1/admin/credit-notes/${cnId}/reject`)
          .set('Authorization', `Bearer ${mainAdminToken}`)
          .send({ reason: 'Admin without approve perm reject' }),
        403,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'You do not have permission to reject credit notes',
      );

      expectErrorEnvelope(
        await request(app.getHttpServer())
          .post(`/api/v1/admin/credit-notes/${cnId}/issue`)
          .set('Authorization', `Bearer ${mainAdminToken}`),
        403,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'You do not have permission to issue credit notes',
      );
    } finally {
      await prisma.rolePermission.createMany({
        data: [
          { roleId: mainAdminRoleId, permissionId: cnApprovePermId },
          { roleId: mainAdminRoleId, permissionId: cnIssuePermId },
        ],
        skipDuplicates: true,
      });
    }

    // 4. Endpoints E, F, G: Admin read/list/download permission checks
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/credit-notes/${cnId}`)
        .set('Authorization', `Bearer ${plainStaffToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'You do not have permission to view credit note details',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/credit-notes/${cnId}`)
        .set('Authorization', `Bearer ${customerAToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Customers must use the customer credit note endpoint',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/credit-notes/${cnId}`)
        .set('x-guest-order-token', guestToken),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Guest accounts cannot access administrative credit note records',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/admin/credit-notes')
        .set('Authorization', `Bearer ${plainStaffToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'You do not have permission to list credit notes',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/admin/credit-notes')
        .set('Authorization', `Bearer ${customerAToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Customers cannot access the administrative credit note list',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/credit-notes/${cnId}/download`)
        .set('Authorization', `Bearer ${plainStaffToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'You do not have permission to download credit note documents',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/credit-notes/${cnId}/download`)
        .set('Authorization', `Bearer ${customerAToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'Customers must use the customer credit note download endpoint',
    );

    // 5. Endpoints H, I: Customer endpoints block staff with 403 and mask foreign/unissued resources with 404
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${intraOrderId}/credit-notes`)
        .set('Authorization', `Bearer ${readerStaffToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'This endpoint is available to the owning customer or a verified guest',
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${intraOrderId}/credit-notes/${cnId}/download`)
        .set('Authorization', `Bearer ${readerStaffToken}`),
      403,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
      'This endpoint is available to the owning customer or a verified guest',
    );

    // Wrong customer on list -> 404 CREDIT_NOTE_ORDER_NOT_FOUND
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${intraOrderId}/credit-notes`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ORDER_NOT_FOUND,
    );

    // Wrong customer on download -> 404 CREDIT_NOTE_NOT_FOUND
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${intraOrderId}/credit-notes/${cnId}/download`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
    );

    // Pending (unissued) credit note is invisible to owning customer
    const custListPending = await request(app.getHttpServer())
      .get(`/api/v1/orders/${intraOrderId}/credit-notes`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(custListPending.body.creditNotes).toHaveLength(0);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${intraOrderId}/credit-notes/${cnId}/download`)
        .set('Authorization', `Bearer ${customerAToken}`),
      404,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
    );

    // Clean up pending draft via MAIN_ADMIN reject so allocations remain clean for next tests
    await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${cnId}/reject`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Resetting allocation after authorization matrix test' })
      .expect(200);
  });

  it('enforces eligibility, allocation limits, rejection release, GST vs Commercial math, and B2B IGST issuance', async () => {
    // 1. Refund not succeeded -> 409 CREDIT_NOTE_REFUND_NOT_SUCCEEDED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraPendingRefundId}/credit-note/prepare`)
        .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
        .send({
          creditNoteType: CreditNoteType.GST,
          reason: 'Should fail because refund is not processed',
          allocations: [{ invoiceLineId: intraInvoiceLineId, creditedQuantity: 1 }],
        }),
      409,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_REFUND_NOT_SUCCEEDED,
    );

    // 2. Refund without issued invoice -> 404 CREDIT_NOTE_INVOICE_NOT_FOUND
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${uninvoicedRefundId}/credit-note/prepare`)
        .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
        .send({
          creditNoteType: CreditNoteType.GST,
          reason: 'Should fail because order has no invoice',
          otherAdjustmentsPaise: 1000,
        }),
      404,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVOICE_NOT_FOUND,
    );

    // 3. Missing allocations -> 409 CREDIT_NOTE_ALLOCATION_REQUIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
        .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
        .send({
          creditNoteType: CreditNoteType.GST,
          reason: 'Missing line or charge allocation',
        }),
      409,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_REQUIRED,
    );

    // 4. Quantity exceeding invoice quantity -> 409 CREDIT_NOTE_ALLOCATION_EXCEEDED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
        .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
        .send({
          creditNoteType: CreditNoteType.GST,
          reason: 'Over-quantity test',
          allocations: [{ invoiceLineId: intraInvoiceLineId, creditedQuantity: 5 }],
        }),
      409,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_EXCEEDED,
    );

    // 5. Credit note amount exceeding processed refund -> 409 CREDIT_NOTE_AMOUNT_EXCEEDS_REFUND
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
        .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
        .send({
          creditNoteType: CreditNoteType.GST,
          reason: 'Exceeds refund cap by adding delivery fee on product refund',
          allocations: [{ invoiceLineId: intraInvoiceLineId, creditedQuantity: 2 }],
          deliveryAdjustmentPaise: 1000,
        }),
      409,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_AMOUNT_EXCEEDS_REFUND,
    );

    // 6. Prepare partial quantity credit note (1 of 2 = 11200 paise, 12% GST intra-state: taxable 10000, CGST 600, SGST 600)
    const partialRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
      .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
      .send({
        creditNoteType: CreditNoteType.GST,
        reason: 'Partial return of 1 unit damaged in transit',
        allocations: [{ invoiceLineId: intraInvoiceLineId, creditedQuantity: 1 }],
      })
      .expect(201);

    const cnPartialId = partialRes.body.creditNoteId as string;
    expect(partialRes.body.amountPaise).toBe(11200);
    expect(partialRes.body.status).toBe(CreditNoteStatus.PENDING_APPROVAL);

    // Cannot issue before approval -> 409 CREDIT_NOTE_INVALID_STATUS_TRANSITION
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/credit-notes/${cnPartialId}/issue`)
        .set('Authorization', `Bearer ${mainAdminToken}`),
      409,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_INVALID_STATUS_TRANSITION,
    );

    // Approve (202) -> Issue (201) -> Idempotent replay (200 with exact same number)
    const approveRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${cnPartialId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Verified damaged return photo and refund reference' })
      .expect(202);
    expect(approveRes.body.status).toBe(CreditNoteStatus.APPROVED);
    expect(approveRes.body.issuanceQueued).toBe(false);

    const issueRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${cnPartialId}/issue`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(201);
    expect(issueRes.body.status).toBe(CreditNoteStatus.ISSUED);
    expect(issueRes.body.creditNoteNumber).toMatch(/^CN\/\d{4}-\d{2}\/\d{4}$/);
    expect(issueRes.body.documentStatus).toBe(CreditNoteDocumentStatus.GENERATED);

    const issueReplay = await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${cnPartialId}/issue`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(200);
    expect(issueReplay.body.creditNoteNumber).toBe(issueRes.body.creditNoteNumber);

    // Admin detail verifies CGST/SGST adjustment math and immutable snapshot
    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/credit-notes/${cnPartialId}`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(detailRes.body.creditedTaxableValuePaise).toBe(10000);
    expect(detailRes.body.cgstAdjustmentPaise).toBe(600);
    expect(detailRes.body.sgstAdjustmentPaise).toBe(600);
    expect(detailRes.body.igstAdjustmentPaise).toBe(0);
    expect(detailRes.body.totalTaxAdjustmentPaise).toBe(1200);
    expect(detailRes.body.totalCreditNoteAmountPaise).toBe(11200);

    // Admin PDF download + SHA-256 verification against PostgreSQL document row
    const pdfDownload = await request(app.getHttpServer())
      .get(`/api/v1/admin/credit-notes/${cnPartialId}/download`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    const pdfBuf = pdfDownload.body as Buffer;
    expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const docRow = await prisma.creditNoteDocument.findUniqueOrThrow({
      where: { creditNoteId: cnPartialId },
    });
    const actualSha = createHash('sha256').update(pdfBuf).digest('hex');
    expect(actualSha).toBe(docRow.sha256Checksum);

    // Prepare & reject second partial credit note -> verifies allocation reservation released on rejection
    const rejDraft = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
      .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
      .send({
        creditNoteType: CreditNoteType.GST,
        reason: 'Wrong line amount test to be rejected',
        allocations: [{ invoiceLineId: intraInvoiceLineId, creditedQuantity: 1 }],
      })
      .expect(201);

    // While pending, preparing another 1 unit exceeds remaining qty (only 0 left)
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/refunds/${intraSucceededRefundId}/credit-note/prepare`)
        .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
        .send({
          creditNoteType: CreditNoteType.GST,
          reason: 'Should fail due to pending reservation',
          allocations: [{ invoiceLineId: intraInvoiceLineId, creditedQuantity: 1 }],
        }),
      409,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ALLOCATION_EXCEEDED,
    );

    await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${rejDraft.body.creditNoteId}/reject`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Need commercial delivery credit separately' })
      .expect(200);

    // Delivery adjustment COMMERCIAL credit note on second refund (0 GST adjustment)
    const deliveryCn = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${intraSecondRefundId}/credit-note/prepare`)
      .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
      .send({
        creditNoteType: CreditNoteType.COMMERCIAL,
        reason: 'Commercial credit for delivery charge goodwill refund',
        deliveryAdjustmentPaise: intraInvoiceDeliveryPaise,
      })
      .expect(201);
    expect(deliveryCn.body.creditNoteType).toBe(CreditNoteType.COMMERCIAL);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${deliveryCn.body.creditNoteId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved delivery goodwill credit note' })
      .expect(202);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${deliveryCn.body.creditNoteId}/issue`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(201);

    const commercialDetail = await request(app.getHttpServer())
      .get(`/api/v1/admin/credit-notes/${deliveryCn.body.creditNoteId}`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(commercialDetail.body.totalTaxAdjustmentPaise).toBe(0);
    expect(commercialDetail.body.deliveryAdjustmentPaise).toBe(intraInvoiceDeliveryPaise);

    // Inter-state B2B GST Credit Note -> IGST adjustment
    const b2bDraft = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${interB2bRefundId}/credit-note/prepare`)
      .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
      .send({
        creditNoteType: CreditNoteType.GST,
        reason: 'Inter-state B2B return of 1 unit',
        allocations: [{ invoiceLineId: interB2bInvoiceLineId, creditedQuantity: 1 }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${b2bDraft.body.creditNoteId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved B2B IGST credit note' })
      .expect(202);

    const b2bIssued = await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${b2bDraft.body.creditNoteId}/issue`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(201);

    const b2bDetail = await request(app.getHttpServer())
      .get(`/api/v1/admin/credit-notes/${b2bIssued.body.creditNoteId}`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(b2bDetail.body.supplyType).toBe(TaxSupplyType.INTER_STATE);
    expect(b2bDetail.body.buyerGstin).toBe(b2bGstin);
    expect(b2bDetail.body.cgstAdjustmentPaise).toBe(0);
    expect(b2bDetail.body.sgstAdjustmentPaise).toBe(0);
    expect(b2bDetail.body.igstAdjustmentPaise).toBe(1200);
    expect(b2bDetail.body.creditedTaxableValuePaise).toBe(10000);

    // Original invoice & refund remain completely unchanged
    const unchangedInv = await prisma.invoice.findUniqueOrThrow({
      where: { id: interB2bInvoiceId },
    });
    expect(unchangedInv.grandTotalPaise).toBe(22400);
    const unchangedRefund = await prisma.refund.findUniqueOrThrow({
      where: { id: interB2bRefundId },
    });
    expect(unchangedRefund.amountPaise).toBe(11200);

    // Admin list filter checks
    const listFiltered = await request(app.getHttpServer())
      .get('/api/v1/admin/credit-notes')
      .query({ invoiceId: intraInvoiceId, status: CreditNoteStatus.ISSUED })
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(listFiltered.body.pagination.total).toBe(2);

    // DB Immutability Triggers block updates/deletes on issued credit notes, lines, and generated docs
    await expect(
      prisma.$executeRaw`UPDATE "credit_notes" SET "total_credit_note_amount_paise" = 1 WHERE "id" = ${b2bIssued.body.creditNoteId}::uuid`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`DELETE FROM "credit_note_lines" WHERE "credit_note_id" = ${b2bIssued.body.creditNoteId}::uuid`,
    ).rejects.toThrow();
    await expect(
      prisma.$executeRaw`UPDATE "credit_note_documents" SET "sha256_checksum" = NULL WHERE "credit_note_id" = ${b2bIssued.body.creditNoteId}::uuid`,
    ).rejects.toThrow();
  });

  it('supports verified guest download, MinIO PDF failure retry without number change, and worker auto-issue on approval', async () => {
    // 1. Guest order credit note end-to-end
    const guestPrep = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${guestRefundId}/credit-note/prepare`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        creditNoteType: CreditNoteType.GST,
        reason: 'Verified guest order full return',
        allocations: [{ invoiceLineId: guestInvoiceLineId, creditedQuantity: 1 }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${guestPrep.body.creditNoteId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved guest credit note' })
      .expect(202);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${guestPrep.body.creditNoteId}/issue`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(201);

    const guestList = await request(app.getHttpServer())
      .get(`/api/v1/orders/${guestOrderId}/credit-notes`)
      .set('x-guest-order-token', guestToken)
      .expect(200);
    expect(guestList.body.creditNotes).toHaveLength(1);
    expect(guestList.body.creditNotes[0].creditNoteId).toBe(guestPrep.body.creditNoteId);

    const guestPdf = await request(app.getHttpServer())
      .get(`/api/v1/orders/${guestOrderId}/credit-notes/${guestPrep.body.creditNoteId}/download`)
      .set('x-guest-order-token', guestToken)
      .expect(200);
    expect(guestPdf.headers['content-type']).toContain('application/pdf');

    // Cross-order check: guest credit note requested via intraOrderId -> 404 CREDIT_NOTE_NOT_FOUND
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${intraOrderId}/credit-notes/${guestPrep.body.creditNoteId}/download`)
        .set('Authorization', `Bearer ${customerAToken}`),
      404,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
    );

    // 2. MinIO failure during initial issuance -> documentStatus=FAILED, keeps same creditNoteNumber on retry
    const retryPrep = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${retryFailPdfRefundId}/credit-note/prepare`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        creditNoteType: CreditNoteType.GST,
        reason: 'PDF failure recovery test',
        allocations: [{ invoiceLineId: retryFailPdfInvoiceLineId, creditedQuantity: 1 }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${retryPrep.body.creditNoteId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved for retry test' })
      .expect(202);

    const originalPut = minioStorage.putPrivatePdfObject.bind(minioStorage);
    let failedIssueRes!: request.Response;
    minioStorage.putPrivatePdfObject = async () => {
      throw new Error('Simulated MinIO outage');
    };
    try {
      failedIssueRes = await request(app.getHttpServer())
        .post(`/api/v1/admin/credit-notes/${retryPrep.body.creditNoteId}/issue`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .expect(201);
    } finally {
      minioStorage.putPrivatePdfObject = originalPut;
    }

    expect(failedIssueRes.body.status).toBe(CreditNoteStatus.ISSUED);
    expect(failedIssueRes.body.documentStatus).toBe(CreditNoteDocumentStatus.FAILED);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/admin/credit-notes/${retryPrep.body.creditNoteId}/download`)
        .set('Authorization', `Bearer ${readerStaffToken}`),
      503,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_DOCUMENT_UNAVAILABLE,
    );

    const retryOk = await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${retryPrep.body.creditNoteId}/document/retry`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(200);
    expect(retryOk.body.creditNoteNumber).toBe(failedIssueRes.body.creditNoteNumber);
    expect(retryOk.body.documentStatus).toBe(CreditNoteDocumentStatus.GENERATED);

    await request(app.getHttpServer())
      .get(
        `/api/v1/orders/${retryFailPdfOrderId}/credit-notes/${retryPrep.body.creditNoteId}/download`,
      )
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    // 3. Auto-issue via BullMQ worker when CompanyTaxProfile.autoIssueCreditNotesOnApproved=true
    await prisma.companyTaxProfile.updateMany({
      where: { isActive: true },
      data: { autoIssueCreditNotesOnApproved: true },
    });

    const autoPrep = await request(app.getHttpServer())
      .post(`/api/v1/admin/refunds/${autoIssueRefundId}/credit-note/prepare`)
      .set('Authorization', `Bearer ${financeCreateOnlyToken}`)
      .send({
        creditNoteType: CreditNoteType.GST,
        reason: 'Auto issue via worker queue test',
        allocations: [{ invoiceLineId: autoIssueInvoiceLineId, creditedQuantity: 1 }],
      })
      .expect(201);

    const autoApprove = await request(app.getHttpServer())
      .post(`/api/v1/admin/credit-notes/${autoPrep.body.creditNoteId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved with auto-issue policy enabled' })
      .expect(202);
    expect(autoApprove.body.issuanceQueued).toBe(true);

    const deadline = Date.now() + 8000;
    let autoStatus: CreditNoteStatus = CreditNoteStatus.APPROVED;
    let autoDocStatus: CreditNoteDocumentStatus | null = null;
    while (Date.now() < deadline) {
      const current = await prisma.creditNote.findUnique({
        where: { id: autoPrep.body.creditNoteId },
        include: { document: true },
      });
      if (
        current?.status === CreditNoteStatus.ISSUED &&
        current.document?.generationStatus === CreditNoteDocumentStatus.GENERATED
      ) {
        autoStatus = current.status;
        autoDocStatus = current.document.generationStatus;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(autoStatus).toBe(CreditNoteStatus.ISSUED);
    expect(autoDocStatus).toBe(CreditNoteDocumentStatus.GENERATED);

    const customerAutoList = await request(app.getHttpServer())
      .get(`/api/v1/orders/${autoIssueOrderId}/credit-notes`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(customerAutoList.body.creditNotes).toHaveLength(1);
  }, 15000);

  it('documents all Task 13 invoice and Task 14 credit note endpoints in Swagger/OpenAPI', () => {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('KISAN API')
      .setVersion('1.0')
      .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'bearer')
      .addApiKey({ type: 'apiKey', in: 'header', name: 'x-guest-order-token' }, 'guest-order-token')
      .build();

    const doc = SwaggerModule.createDocument(app, swaggerConfig);
    const paths = Object.keys(doc.paths);

    const expectedPaths = [
      '/api/v1/admin/tax-configuration/company-profile',
      '/api/v1/admin/tax-configuration/products/{productId}/classification',
      '/api/v1/admin/orders/{orderId}/invoice/generate',
      '/api/v1/admin/invoices/{invoiceId}',
      '/api/v1/admin/invoices',
      '/api/v1/admin/invoices/{invoiceId}/download',
      '/api/v1/admin/invoices/{invoiceId}/document/retry',
      '/api/v1/orders/{orderId}/invoice',
      '/api/v1/orders/{orderId}/invoice/download',
      '/api/v1/admin/refunds/{refundId}/credit-note/prepare',
      '/api/v1/admin/credit-notes/{creditNoteId}/approve',
      '/api/v1/admin/credit-notes/{creditNoteId}/reject',
      '/api/v1/admin/credit-notes/{creditNoteId}/issue',
      '/api/v1/admin/credit-notes/{creditNoteId}/document/retry',
      '/api/v1/admin/credit-notes/{creditNoteId}',
      '/api/v1/admin/credit-notes',
      '/api/v1/admin/credit-notes/{creditNoteId}/download',
      '/api/v1/orders/{orderId}/credit-notes',
      '/api/v1/orders/{orderId}/credit-notes/{creditNoteId}/download',
    ];

    for (const expectedPath of expectedPaths) {
      expect(paths).toContain(expectedPath);
    }

    const prepareOp = doc.paths['/api/v1/admin/refunds/{refundId}/credit-note/prepare']?.post;
    expect(prepareOp?.responses?.['201']).toBeDefined();
    expect(prepareOp?.responses?.['403']).toBeDefined();
    expect(prepareOp?.responses?.['409']).toBeDefined();

    const customerListOp = doc.paths['/api/v1/orders/{orderId}/credit-notes']?.get;
    expect(customerListOp?.responses?.['200']).toBeDefined();
    expect(customerListOp?.responses?.['401']).toBeDefined();
    expect(customerListOp?.responses?.['403']).toBeDefined();
    expect(customerListOp?.responses?.['404']).toBeDefined();
  });
});
