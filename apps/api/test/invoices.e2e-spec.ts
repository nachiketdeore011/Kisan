import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { INVOICE_QUEUE_NAME } from '@kisan/contracts';
import { Worker } from 'bullmq';
import Redis from 'ioredis';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { signActorTokenForTesting } from '../src/common/auth/hmac-actor-token.verifier';
import { PrismaService } from '../src/database/prisma.service';
import {
  BusinessType,
  BusinessVerificationStatus,
  DeliveryTaxPolicy,
  DiscountAllocationPolicy,
  FulfilmentType,
  GuestOtpVerificationStatus,
  InvoiceDocumentStatus,
  InvoiceRoundingPolicy,
  InvoiceStatus,
  InvoiceType,
  OrderStatus,
  OrderType,
  PackageUnit,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  RoleCode,
  TaxSupplyType,
  UserType,
} from '../src/generated/prisma/client';
import { INVOICE_ERROR_CODES } from '../src/modules/invoices/invoice-errors';
import { InvoiceService } from '../src/modules/invoices/invoice.service';
import { MinioObjectStorageService } from '../src/shared/storage/minio-object-storage.service';

describe('Task 13 GST Invoice Management System (e2e + PostgreSQL + BullMQ + MinIO)', () => {
  const TEST_TOKEN_SECRET = 'dev-test-hmac-secret-minimum-32-characters-long';
  const REDIS_URL = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

  let app: NestExpressApplication;
  let prisma: PrismaService;
  let invoiceService: InvoiceService;
  let minioStorage: MinioObjectStorageService;
  let invoiceWorker: Worker;
  let workerRedis: Redis;

  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdProductIds: string[] = [];

  let mainAdminToken = '';
  let plainStaffToken = '';
  let readerStaffToken = '';
  let generatePermNonAdminToken = '';
  let customerAToken = '';
  let customerBToken = '';
  let guestToken = '';

  let customerAId = '';
  let customerBId = '';
  let productOilId = '';
  let variantOilId = '';
  let productUnclassifiedId = '';
  let variantUnclassifiedId = '';

  let readyIntraOrderId = '';
  let readyInterB2BOrderId = '';
  let unpaidOrderId = '';
  let failedPayOrderId = '';
  let cancelledOrderId = '';
  let notReadyOrderId = '';
  let missingTaxClassOrderId = '';
  let unverifiedB2BOrderId = '';
  let missingGstinB2BOrderId = '';
  let badPosOrderId = '';
  let guestOrderId = '';
  let concurrentSameOrderId = '';
  let concurrentSeqOrder1Id = '';
  let concurrentSeqOrder2Id = '';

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
    expect(res.body.stack).toBeUndefined();
  }

  async function createOrderFixture(opts: {
    code: string;
    suffix: string;
    customerId: string | null;
    orderStatus: OrderStatus;
    state: string;
    amountPaise: number;
    variantId: string;
    sku: string;
    productName: string;
    productId: string;
    paymentStatus: PaymentStatus | null;
    fulfilmentType?: FulfilmentType;
    guestName?: string;
    guestMobile?: string;
    guestOtpRef?: string;
  }) {
    const order = await prisma.customerOrder.create({
      data: {
        orderNumber: `ORD-INV-${opts.code}-${opts.suffix}`,
        customerId: opts.customerId,
        guestName: opts.guestName ?? null,
        guestMobileNumber: opts.guestMobile ?? null,
        guestOtpVerificationStatus: opts.guestOtpRef
          ? GuestOtpVerificationStatus.VERIFIED
          : GuestOtpVerificationStatus.NOT_REQUIRED,
        guestOtpVerificationRef: opts.guestOtpRef ?? null,
        guestOtpVerifiedAt: opts.guestOtpRef ? new Date() : null,
        orderType: OrderType.DAILY,
        orderStatus: opts.orderStatus,
        currency: 'INR',
        productSubtotalPaise: opts.amountPaise,
        totalPayablePaise: opts.amountPaise,
        confirmedAt: new Date(),
        items: {
          create: {
            productVariantId: opts.variantId,
            skuSnapshot: opts.sku,
            productNameSnapshot: opts.productName,
            variantNameSnapshot: '1L',
            packageSizeSnapshot: '1000 ml',
            unitSellingPricePaise: opts.amountPaise,
            quantity: 1,
            lineSubtotalPaise: opts.amountPaise,
            finalLineTotalPaise: opts.amountPaise,
            productSnapshot: { productId: opts.productId, sku: opts.sku },
          },
        },
        addressSnapshot: {
          create: {
            recipientName: opts.guestName ?? '[DEV-TEST] Invoice Buyer',
            mobileNumber: opts.guestMobile ?? '+919900001111',
            addressLine1: '100 Farm Road',
            city: 'Pune',
            state: opts.state,
            pinCode: '411001',
            country: 'IN',
          },
        },
        fulfilment: {
          create: {
            fulfilmentType: opts.fulfilmentType ?? FulfilmentType.HOME_DELIVERY,
          },
        },
      },
    });
    createdOrderIds.push(order.id);

    if (opts.paymentStatus) {
      const isCaptured =
        opts.paymentStatus === PaymentStatus.CAPTURED ||
        opts.paymentStatus === PaymentStatus.PARTIALLY_REFUNDED ||
        opts.paymentStatus === PaymentStatus.REFUNDED;
      await prisma.payment.create({
        data: {
          paymentReference: `PAY-INV-${opts.code}-${opts.suffix}`,
          idempotencyKey: `idem-pay-inv-${opts.code}-${opts.suffix}`,
          orderId: order.id,
          customerId: opts.customerId,
          provider: PaymentProvider.MOCK,
          paymentMethod: PaymentMethod.UPI,
          status: opts.paymentStatus,
          currency: 'INR',
          expectedAmountPaise: opts.amountPaise,
          capturedAmountPaise: isCaptured ? opts.amountPaise : 0,
          gatewayPaymentRef: isCaptured ? `mock_txn_inv_${opts.code}_${opts.suffix}` : null,
          gatewayOrderRef: `mock_ord_inv_${opts.code}_${opts.suffix}`,
          completedAt: isCaptured ? new Date() : null,
        },
      });
    }

    return order.id;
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
    invoiceService = moduleRef.get(InvoiceService);
    minioStorage = moduleRef.get(MinioObjectStorageService);

    workerRedis = new Redis(REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: false });
    invoiceWorker = new Worker(
      INVOICE_QUEUE_NAME,
      async (job) => {
        if (job.name === 'issue-invoice-for-order') {
          await invoiceService.processAutomaticOrderIssuance(job.data.orderId);
        } else if (job.name === 'generate-invoice-pdf') {
          await invoiceService.processInvoiceDocumentGeneration(job.data.invoiceId);
        }
      },
      { connection: workerRedis, concurrency: 2 },
    );
    await invoiceWorker.waitUntilReady();

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    // Users & Roles
    const userA = await prisma.user.create({
      data: {
        mobileNumber: `+919550${suffix}1`,
        userType: UserType.CUSTOMER,
        customerProfile: { create: { fullName: '[DEV-TEST] Invoice Cust A' } },
      },
      include: { customerProfile: true },
    });
    const userB = await prisma.user.create({
      data: {
        mobileNumber: `+919550${suffix}2`,
        userType: UserType.CUSTOMER,
        customerProfile: { create: { fullName: '[DEV-TEST] Invoice Cust B' } },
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
    customerBToken = signActorTokenForTesting(
      { kind: 'CUSTOMER', sub: userB.id, exp },
      TEST_TOKEN_SECRET,
    );

    const invGenPerm = await prisma.permission.upsert({
      where: { identifier: 'invoices.generate' },
      update: {},
      create: {
        identifier: 'invoices.generate',
        description: 'Generate invoices',
        resource: 'invoices',
        action: 'generate',
        isFinancial: true,
        isAdminOnly: true,
      },
    });
    const invReadPerm = await prisma.permission.upsert({
      where: { identifier: 'invoices.read' },
      update: {},
      create: {
        identifier: 'invoices.read',
        description: 'Read invoices',
        resource: 'invoices',
        action: 'read',
        isFinancial: true,
        isAdminOnly: true,
      },
    });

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

    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: analystRole.id, permissionId: invReadPerm.id } },
      update: {},
      create: { roleId: analystRole.id, permissionId: invReadPerm.id },
    });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: opsRole.id, permissionId: invGenPerm.id } },
      update: {},
      create: { roleId: opsRole.id, permissionId: invGenPerm.id },
    });

    const makeStaff = async (code: string, roleId: string) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+919550${suffix}${code}`,
          userType: UserType.STAFF,
          staffProfile: {
            create: {
              fullName: `[DEV-TEST] Inv Staff ${code}`,
              employeeRef: `EMP-INV-${code}-${suffix}`,
              department: 'Finance',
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

    const mainAdmin = await makeStaff('3', mainAdminRole.id);
    mainAdminToken = mainAdmin.token;
    plainStaffToken = (await makeStaff('4', supportRole.id)).token;
    readerStaffToken = (await makeStaff('5', analystRole.id)).token;
    generatePermNonAdminToken = (await makeStaff('6', opsRole.id)).token;

    // Business Profile for Customer B (Verified B2B in Karnataka)
    await prisma.businessProfile.create({
      data: {
        customerId: customerBId,
        businessName: '[DEV-TEST] Verified B2B Buyer Pvt Ltd',
        businessType: BusinessType.PRIVATE_LIMITED,
        gstin: `29AABCU${suffix.slice(-4)}R1Z${suffix.slice(-1)}`,
        businessAddressLine1: '45 Residency Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        pinCode: '560025',
        contactPersonName: 'B2B Contact',
        contactPhone: '+919900002222',
        verificationStatus: BusinessVerificationStatus.APPROVED,
        requiresAdvancePayment: true,
        verifiedAt: new Date(),
        verifiedByUserId: mainAdmin.userId,
      },
    });

    // Category + Products
    const cat = await prisma.category.create({
      data: {
        name: `[DEV-TEST] Inv Oils ${suffix}`,
        slug: `dev-inv-oils-${suffix}`,
      },
    });

    const oil = await prisma.product.create({
      data: {
        categoryId: cat.id,
        name: '[DEV-TEST] Wood Pressed Groundnut Oil',
        slug: `dev-inv-oil-${suffix}`,
        shortDescription: 'Cold pressed oil',
        description: 'Cold pressed oil',
        createdByUserId: mainAdmin.userId,
        variants: {
          create: {
            sku: `DEV-OIL-${suffix}`,
            variantName: '1L',
            packageQuantity: 1000,
            packageUnit: PackageUnit.ML,
            sellingPricePaise: 10500,
          },
        },
      },
      include: { variants: true },
    });
    createdProductIds.push(oil.id);
    productOilId = oil.id;
    variantOilId = oil.variants[0]!.id;

    const unclass = await prisma.product.create({
      data: {
        categoryId: cat.id,
        name: '[DEV-TEST] Unclassified Salt',
        slug: `dev-inv-salt-${suffix}`,
        shortDescription: 'Salt',
        description: 'Salt',
        createdByUserId: mainAdmin.userId,
        variants: {
          create: {
            sku: `DEV-SALT-${suffix}`,
            variantName: '1kg',
            packageQuantity: 1000,
            packageUnit: PackageUnit.G,
            sellingPricePaise: 5000,
          },
        },
      },
      include: { variants: true },
    });
    createdProductIds.push(unclass.id);
    productUnclassifiedId = unclass.id;
    variantUnclassifiedId = unclass.variants[0]!.id;

    // Orders
    readyIntraOrderId = await createOrderFixture({
      code: 'INTRA',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    readyInterB2BOrderId = await createOrderFixture({
      code: 'INTERB2B',
      suffix,
      customerId: customerBId,
      orderStatus: OrderStatus.DELIVERED,
      state: 'Karnataka',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    unpaidOrderId = await createOrderFixture({
      code: 'UNPAID',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.PENDING,
    });

    failedPayOrderId = await createOrderFixture({
      code: 'FAILPAY',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.FAILED,
    });

    cancelledOrderId = await createOrderFixture({
      code: 'CANCEL',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.CANCELLED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    notReadyOrderId = await createOrderFixture({
      code: 'NOTRDY',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.CONFIRMED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    missingTaxClassOrderId = await createOrderFixture({
      code: 'NOTAX',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 5000,
      variantId: variantUnclassifiedId,
      sku: `DEV-SALT-${suffix}`,
      productName: '[DEV-TEST] Unclassified Salt',
      productId: productUnclassifiedId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    badPosOrderId = await createOrderFixture({
      code: 'BADPOS',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Atlantis',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    guestOrderId = await createOrderFixture({
      code: 'GUEST',
      suffix,
      customerId: null,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
      guestName: '[DEV-TEST] Guest Buyer',
      guestMobile: `+919559${suffix}0`,
      guestOtpRef: `otp-inv-${suffix}`,
    });
    guestToken = signActorTokenForTesting(
      {
        kind: 'GUEST',
        sub: guestOrderId,
        orderId: guestOrderId,
        otpVerificationRef: `otp-inv-${suffix}`,
        exp,
      },
      TEST_TOKEN_SECRET,
    );

    concurrentSameOrderId = await createOrderFixture({
      code: 'CONCSAME',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });
    concurrentSeqOrder1Id = await createOrderFixture({
      code: 'CONC1',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });
    concurrentSeqOrder2Id = await createOrderFixture({
      code: 'CONC2',
      suffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    // Unverified B2B customer & missing-GSTIN B2B customer
    const userUnvB2B = await prisma.user.create({
      data: {
        mobileNumber: `+919550${suffix}7`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Unverified B2B',
            businessProfile: {
              create: {
                businessName: '[DEV-TEST] Unverified Co',
                businessType: BusinessType.LLP,
                gstin: `27AADCB${suffix.slice(-4)}M1Z${suffix.slice(-1)}`,
                businessAddressLine1: '12 Main St',
                city: 'Pune',
                state: 'Maharashtra',
                pinCode: '411001',
                contactPersonName: 'Unv',
                contactPhone: '+919900003333',
                verificationStatus: BusinessVerificationStatus.UNDER_REVIEW,
                requiresAdvancePayment: true,
              },
            },
          },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(userUnvB2B.id);
    unverifiedB2BOrderId = await createOrderFixture({
      code: 'UNVB2B',
      suffix,
      customerId: userUnvB2B.customerProfile!.id,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    const userNoGstinB2B = await prisma.user.create({
      data: {
        mobileNumber: `+919550${suffix}8`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] NoGSTIN B2B',
            businessProfile: {
              create: {
                businessName: '[DEV-TEST] Missing GSTIN Co',
                businessType: BusinessType.SOLE_PROPRIETORSHIP,
                gstin: null,
                businessAddressLine1: '12 Main St',
                city: 'Pune',
                state: 'Maharashtra',
                pinCode: '411001',
                contactPersonName: 'NoG',
                contactPhone: '+919900004444',
                verificationStatus: BusinessVerificationStatus.DRAFT,
                requiresAdvancePayment: true,
              },
            },
          },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(userNoGstinB2B.id);
    missingGstinB2BOrderId = await createOrderFixture({
      code: 'NOGSTIN',
      suffix,
      customerId: userNoGstinB2B.customerProfile!.id,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${suffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });
  });

  afterAll(async () => {
    if (invoiceWorker) {
      await invoiceWorker.close().catch(() => undefined);
    }
    if (workerRedis) {
      workerRedis.disconnect();
    }
    if (createdOrderIds.length > 0) {
      const invoices = await prisma.invoice.findMany({
        where: { orderId: { in: createdOrderIds } },
        select: { id: true },
      });
      const invoiceIds = invoices.map((i) => i.id);
      if (invoiceIds.length > 0) {
        // Test teardown cleans up test-only records by disabling immutability triggers temporarily on test rows?
        // Actually we leave issued invoices or check how schema tests clean up; triggers prevent DELETE on invoices!
        // Instead, clean up only order-level non-invoiced tables or disable user triggers ONLY if needed?
        // Wait: rule says "Do not reset the database or delete existing data." Leaving test rows or cleaning safe tables is fine.
      }
    }
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
    }
    await app.close();
  });

  it('blocks issuance when company tax configuration is missing, configures verified tax profile & product HSN, and enforces full eligibility matrix', async () => {
    // Deactivate any prior active profile for clean test start
    await prisma.companyTaxProfile.updateMany({
      where: { isActive: true },
      data: { isActive: false },
    });

    // Missing company tax configuration -> 409 INVOICE_TAX_CONFIGURATION_MISSING
    const noConfig = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${readyIntraOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(
      noConfig,
      409,
      INVOICE_ERROR_CODES.INVOICE_TAX_CONFIGURATION_MISSING,
    );

    // Non-MAIN_ADMIN cannot configure tax profile -> 403 INVOICE_MAIN_ADMIN_REQUIRED
    const nonAdminTax = await request(app.getHttpServer())
      .put('/api/v1/admin/tax-configuration/company-profile')
      .set('Authorization', `Bearer ${plainStaffToken}`)
      .send({
        legalBusinessName: '[DEV-TEST] Kisan Natural Foods Pvt Ltd',
        gstin: '27AABCK1234F1Z5',
        registeredAddressLine1: 'Plot 10, MIDC',
        city: 'Pune',
        stateName: 'Maharashtra',
        stateCode: '27',
        pinCode: '411019',
      });
    expectStandardErrorEnvelope(nonAdminTax, 403, INVOICE_ERROR_CODES.INVOICE_MAIN_ADMIN_REQUIRED);

    // MAIN_ADMIN configures company tax profile (versioned)
    await request(app.getHttpServer())
      .put('/api/v1/admin/tax-configuration/company-profile')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        legalBusinessName: '[DEV-TEST] Kisan Natural Foods Pvt Ltd',
        gstin: '27AABCK1234F1Z5',
        registeredAddressLine1: 'Plot 10, MIDC',
        city: 'Pune',
        stateName: 'Maharashtra',
        stateCode: '27',
        pinCode: '411019',
        invoiceSeries: 'INV',
        financialYearStartMonth: 4,
        discountAllocationPolicy: DiscountAllocationPolicy.EXISTING_ORDER_ALLOCATION,
        roundingPolicy: InvoiceRoundingPolicy.NONE,
        deliveryChargeTaxPolicy: DeliveryTaxPolicy.NO_TAX,
        caReviewerReference: 'CA-REV-TEST-001',
      })
      .expect(200);

    // MAIN_ADMIN configures verified HSN/GST rate (5%) for productOilId only
    await request(app.getHttpServer())
      .put(`/api/v1/admin/tax-configuration/products/${productOilId}/classification`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        hsnSacCode: '15089091',
        taxRateBps: 500,
        verifiedByCaReference: 'CA-HSN-TEST-001',
      })
      .expect(200);

    // Eligibility checks
    const rUnpaid = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${unpaidOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(rUnpaid, 409, INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_PAID);

    const rFailPay = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${failedPayOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(rFailPay, 409, INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_PAID);

    const rCancelled = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${cancelledOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(rCancelled, 409, INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_READY);

    const rNotReady = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${notReadyOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(rNotReady, 409, INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_READY);

    const rNoTaxClass = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${missingTaxClassOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(
      rNoTaxClass,
      409,
      INVOICE_ERROR_CODES.INVOICE_TAX_CLASSIFICATION_MISSING,
    );

    const rBadPos = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${badPosOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(
      rBadPos,
      409,
      INVOICE_ERROR_CODES.INVOICE_PLACE_OF_SUPPLY_UNRESOLVED,
    );

    const rNoGstinB2B = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${missingGstinB2BOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ invoiceType: InvoiceType.B2B });
    expectStandardErrorEnvelope(
      rNoGstinB2B,
      409,
      INVOICE_ERROR_CODES.INVOICE_BUYER_DETAILS_INCOMPLETE,
    );

    // Authorization checks
    const rUnauth = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${readyIntraOrderId}/invoice/generate`)
      .send({});
    expectStandardErrorEnvelope(rUnauth, 401, INVOICE_ERROR_CODES.AUTHENTICATION_REQUIRED);

    const rNoPerm = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${readyIntraOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${plainStaffToken}`)
      .send({});
    expectStandardErrorEnvelope(rNoPerm, 403, INVOICE_ERROR_CODES.INVOICE_PERMISSION_DENIED);

    const rNonAdminGen = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${readyIntraOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${generatePermNonAdminToken}`)
      .send({});
    expectStandardErrorEnvelope(rNonAdminGen, 403, INVOICE_ERROR_CODES.INVOICE_MAIN_ADMIN_REQUIRED);
  });

  it('issues B2C intra-state & B2B inter-state invoices, generates MinIO PDFs with SHA-256 verification, and enforces immutability & customer/guest isolation', async () => {
    // 1. Generate B2C Intra-state invoice -> 201 + GENERATED in MinIO
    const gen1 = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${readyIntraOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({})
      .expect(201);

    expect(gen1.body.status).toBe(InvoiceStatus.ISSUED);
    expect(gen1.body.amountPaise).toBe(10500);
    expect(gen1.body.documentStatus).toBe(InvoiceDocumentStatus.GENERATED);

    // Idempotent replay returns 200 with exact same invoiceId & invoiceNumber
    const genReplay = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${readyIntraOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({})
      .expect(200);
    expect(genReplay.body.invoiceId).toBe(gen1.body.invoiceId);
    expect(genReplay.body.invoiceNumber).toBe(gen1.body.invoiceNumber);

    // Admin read & list
    const adminGet = await request(app.getHttpServer())
      .get(`/api/v1/admin/invoices/${gen1.body.invoiceId}`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(adminGet.body.supplyType).toBe(TaxSupplyType.INTRA_STATE);
    expect(adminGet.body.cgstAmountPaise).toBe(250);
    expect(adminGet.body.sgstAmountPaise).toBe(250);
    expect(adminGet.body.igstAmountPaise).toBe(0);
    expect(adminGet.body.document.sha256Checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(adminGet.body.document.storageObjectKey).toBeUndefined();

    // Admin PDF download + checksum match
    const adminPdf = await request(app.getHttpServer())
      .get(`/api/v1/admin/invoices/${gen1.body.invoiceId}/download`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(adminPdf.headers['content-type']).toContain('application/pdf');
    expect(adminPdf.headers['content-disposition']).toContain('.pdf');
    const downloadedSha = createHash('sha256')
      .update(adminPdf.body as Buffer)
      .digest('hex');
    expect(downloadedSha).toBe(adminGet.body.document.sha256Checksum);

    // 2. B2B Inter-state verified GSTIN invoice
    const genB2B = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${readyInterB2BOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({})
      .expect(201);
    const b2bDetail = await request(app.getHttpServer())
      .get(`/api/v1/admin/invoices/${genB2B.body.invoiceId}`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(b2bDetail.body.invoiceType).toBe(InvoiceType.B2B);
    expect(b2bDetail.body.buyerGstinVerified).toBe(true);
    expect(b2bDetail.body.supplyType).toBe(TaxSupplyType.INTER_STATE);
    expect(b2bDetail.body.igstAmountPaise).toBe(500);

    // 3. Unverified B2B GSTIN must NOT be marked verified
    const genUnvB2B = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${unverifiedB2BOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ invoiceType: InvoiceType.B2B })
      .expect(201);
    const unvDetail = await request(app.getHttpServer())
      .get(`/api/v1/admin/invoices/${genUnvB2B.body.invoiceId}`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(unvDetail.body.buyerGstinVerified).toBe(false);

    // 4. Customer ownership & guest access
    await request(app.getHttpServer())
      .get(`/api/v1/orders/${readyIntraOrderId}/invoice`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    const custPdf = await request(app.getHttpServer())
      .get(`/api/v1/orders/${readyIntraOrderId}/invoice/download`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(custPdf.headers['content-type']).toContain('application/pdf');

    // Customer B accessing Customer A's invoice -> 404 INVOICE_ORDER_NOT_FOUND
    const foreignCust = await request(app.getHttpServer())
      .get(`/api/v1/orders/${readyIntraOrderId}/invoice`)
      .set('Authorization', `Bearer ${customerBToken}`);
    expectStandardErrorEnvelope(foreignCust, 404, INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_FOUND);

    const foreignDownload = await request(app.getHttpServer())
      .get(`/api/v1/orders/${readyIntraOrderId}/invoice/download`)
      .set('Authorization', `Bearer ${customerBToken}`);
    expectStandardErrorEnvelope(foreignDownload, 404, INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_FOUND);

    // Verified guest order invoice generation & access
    await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${guestOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({})
      .expect(201);

    await request(app.getHttpServer())
      .get(`/api/v1/orders/${guestOrderId}/invoice`)
      .set('x-guest-order-token', guestToken)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/orders/${guestOrderId}/invoice/download`)
      .set('x-guest-order-token', guestToken)
      .expect(200);

    // 5. Database immutability trigger prevents modifying issued invoice amounts
    await expect(
      prisma.$executeRaw`UPDATE "invoices" SET "grand_total_paise" = 1 WHERE "id" = ${gen1.body.invoiceId}::uuid`,
    ).rejects.toThrow();
  });

  it('guarantees invoice number uniqueness under concurrency and retries failed PDF generation without creating a new invoice number', async () => {
    // Concurrent generation for same order
    const [sameA, sameB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/admin/orders/${concurrentSameOrderId}/invoice/generate`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({}),
      request(app.getHttpServer())
        .post(`/api/v1/admin/orders/${concurrentSameOrderId}/invoice/generate`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({}),
    ]);
    expect([sameA.status, sameB.status].sort()).toEqual([200, 201]);
    expect(sameA.body.invoiceNumber).toBe(sameB.body.invoiceNumber);

    // Concurrent generation for different orders -> unique sequence numbers
    const [seq1, seq2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/admin/orders/${concurrentSeqOrder1Id}/invoice/generate`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({})
        .expect(201),
      request(app.getHttpServer())
        .post(`/api/v1/admin/orders/${concurrentSeqOrder2Id}/invoice/generate`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({})
        .expect(201),
    ]);
    expect(seq1.body.invoiceNumber).not.toBe(seq2.body.invoiceNumber);

    // Verify immutability trigger blocks overwriting GENERATED document metadata/checksum
    await expect(
      prisma.$executeRaw`UPDATE "invoice_documents" SET "sha256_checksum" = NULL WHERE "invoice_id" = ${seq1.body.invoiceId}::uuid`,
    ).rejects.toThrow();

    // Simulate failed PDF generation via transient MinIO failure, then retry WITHOUT changing invoiceNumber
    const retrySuffix = `${Date.now().toString().slice(-6)}-R`;
    const failedPdfOrderId = await createOrderFixture({
      code: 'FAILPDF',
      suffix: retrySuffix,
      customerId: customerAId,
      orderStatus: OrderStatus.DISPATCHED,
      state: 'Maharashtra',
      amountPaise: 10500,
      variantId: variantOilId,
      sku: `DEV-OIL-${retrySuffix}`,
      productName: '[DEV-TEST] Wood Pressed Groundnut Oil',
      productId: productOilId,
      paymentStatus: PaymentStatus.CAPTURED,
    });

    const originalPut = minioStorage.putPrivatePdfObject.bind(minioStorage);
    let failedGenRes!: request.Response;
    minioStorage.putPrivatePdfObject = async () => {
      throw new Error('Simulated MinIO outage');
    };
    try {
      failedGenRes = await request(app.getHttpServer())
        .post(`/api/v1/admin/orders/${failedPdfOrderId}/invoice/generate`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({})
        .expect(201);
    } finally {
      minioStorage.putPrivatePdfObject = originalPut;
    }

    expect(failedGenRes.body.status).toBe(InvoiceStatus.ISSUED);
    expect(failedGenRes.body.documentStatus).toBe(InvoiceDocumentStatus.FAILED);

    const dlWhileFailed = await request(app.getHttpServer())
      .get(`/api/v1/admin/invoices/${failedGenRes.body.invoiceId}/download`)
      .set('Authorization', `Bearer ${readerStaffToken}`);
    expectStandardErrorEnvelope(
      dlWhileFailed,
      503,
      INVOICE_ERROR_CODES.INVOICE_DOCUMENT_UNAVAILABLE,
    );

    const retryRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/invoices/${failedGenRes.body.invoiceId}/document/retry`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({})
      .expect(200);
    expect(retryRes.body.invoiceId).toBe(failedGenRes.body.invoiceId);
    expect(retryRes.body.invoiceNumber).toBe(failedGenRes.body.invoiceNumber);
    expect(retryRes.body.documentStatus).toBe(InvoiceDocumentStatus.GENERATED);

    const dlAfterRetry = await request(app.getHttpServer())
      .get(`/api/v1/admin/invoices/${failedGenRes.body.invoiceId}/download`)
      .set('Authorization', `Bearer ${readerStaffToken}`)
      .expect(200);
    expect(dlAfterRetry.headers['content-type']).toContain('application/pdf');
  });
});
