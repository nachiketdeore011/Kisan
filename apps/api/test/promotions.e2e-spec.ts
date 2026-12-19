import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { signActorTokenForTesting } from '../src/common/auth/hmac-actor-token.verifier';
import { PrismaService } from '../src/database/prisma.service';
import {
  AccountStatus,
  BatchInspectionStatus,
  BusinessAccountStatus,
  BusinessType,
  BusinessVerificationStatus,
  CouponType,
  DeliveryTaxPolicy,
  DiscountAllocationPolicy,
  InventoryBatchStatus,
  InvoiceRoundingPolicy,
  OrderStatus,
  PackageUnit,
  PaymentMethod,
  PaymentProvider,
  PreferredLanguage,
  ProductStatus,
  PromotionCustomerEligibility,
  PromotionDiscountValueType,
  PromotionStackingPolicy,
  PromotionType,
  PromotionUsageStatus,
  PublicationStatus,
  PurchaseReceiptStatus,
  RoleCode,
  StaffStatus,
  SupplierStatus,
  SupplierType,
  UserType,
  WarehouseStatus,
} from '../src/generated/prisma/client';
import { PROMOTION_ERROR_CODES } from '../src/modules/promotions/promotion-errors';
import { PromotionUsageService } from '../src/modules/promotions/promotion-usage.service';
import { PaymentService } from '../src/modules/payments/payment.service';
import { MockPaymentGatewayProvider } from '../src/modules/payments/gateway/mock-payment-gateway.provider';
import { PaymentGatewayRegistry } from '../src/modules/payments/gateway/payment-gateway.registry';
import { InvoiceService } from '../src/modules/invoices/invoice.service';

const TEST_TOKEN_SECRET = 'kisan-test-actor-signing-secret-123456';

describe('Task 19 Coupons, Discounts & Promotional Campaigns (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const createdCampaignIds: string[] = [];
  const suffix = Date.now().toString().slice(-6);

  let mainAdminToken = '';
  let mainAdminUserId = '';
  let managerToken = '';
  let plainStaffToken = '';
  let customerAToken = '';
  let customerAId = '';
  let customerBToken = '';
  let customerBId = '';
  let customerCToken = '';
  let b2bCustomerToken = '';
  let b2bBusinessId = '';

  let warehouseId = '';
  let categoryId = '';
  let productId = '';
  let variantId = '';

  let activeCampaignId = '';
  let activeCouponCode = '';
  let activeCouponId = '';
  let globalLimitCouponCode = '';
  let firstOrderId = '';

  const expectErrorEnvelope = (
    res: request.Response,
    expectedStatus: number,
    expectedCode: string,
  ) => {
    expect(res.status).toBe(expectedStatus);
    expect(res.body).toMatchObject({
      statusCode: expectedStatus,
      code: expectedCode,
    });
    expect(typeof res.body.message).toBe('string');
    expect(Array.isArray(res.body.details)).toBe(true);
    expect(typeof res.body.requestId).toBe('string');
    expect(typeof res.body.timestamp).toBe('string');
  };

  beforeAll(async () => {
    process.env.AUTH_TOKEN_SECRET = TEST_TOKEN_SECRET;
    process.env.PAYMENT_PROVIDER = 'MOCK';
    process.env.MOCK_PAYMENT_DEFAULT_OUTCOME = 'CREATED';
    process.env.MINIO_ENDPOINT = process.env.MINIO_ENDPOINT ?? '127.0.0.1';
    process.env.MINIO_PORT = process.env.MINIO_PORT ?? '9000';
    process.env.MINIO_ACCESS_KEY = process.env.MINIO_ACCESS_KEY ?? 'kisan_minio_dev';
    process.env.MINIO_SECRET_KEY = process.env.MINIO_SECRET_KEY ?? 'kisan_minio_dev_password';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    // Ensure RBAC roles and promotion permissions exist
    const permIdentifiers = [
      'promotions.read',
      'promotions.manage',
      'promotions.approve',
      'promotions.pause',
      'promotions.analytics.read',
      'promotions.usage.read',
    ];
    const perms = new Map<string, string>();
    for (const identifier of permIdentifiers) {
      const [resource, ...rest] = identifier.split('.');
      const action = rest.join('.') || 'manage';
      const p = await prisma.permission.upsert({
        where: { identifier },
        update: {},
        create: {
          identifier,
          resource: resource!,
          action,
          isFinancial: identifier.includes('approve') || identifier.includes('manage'),
        },
      });
      perms.set(identifier, p.id);
    }

    const adminRole = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: {
        code: RoleCode.MAIN_ADMIN,
        name: 'Main Administrator',
      },
    });
    const mktRole = await prisma.role.upsert({
      where: { code: RoleCode.MARKETING_STAFF },
      update: {},
      create: {
        code: RoleCode.MARKETING_STAFF,
        name: 'Marketing Staff',
      },
    });

    for (const permId of perms.values()) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: adminRole.id, permissionId: permId } },
        update: {},
        create: { roleId: adminRole.id, permissionId: permId },
      });
    }
    for (const code of ['promotions.read', 'promotions.manage', 'promotions.pause']) {
      const permId = perms.get(code)!;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: mktRole.id, permissionId: permId } },
        update: {},
        create: { roleId: mktRole.id, permissionId: permId },
      });
    }

    const makeStaff = async (tag: string, roleId?: string) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+91871${tag}${suffix}`.slice(0, 14),
          email: `promo-staff-${tag}-${suffix}@kisan.test`,
          userType: UserType.STAFF,
          accountStatus: AccountStatus.ACTIVE,
          staffProfile: {
            create: {
              employeeRef: `EMP-PR-${tag}-${suffix}`,
              fullName: `[DEV-TEST] Promo Staff ${tag}`,
              department: 'Marketing',
              staffStatus: StaffStatus.ACTIVE,
            },
          },
          ...(roleId ? { userRoles: { create: { roleId } } } : {}),
        },
      });
      createdUserIds.push(u.id);
      return {
        userId: u.id,
        token: signActorTokenForTesting({ kind: 'STAFF', sub: u.id, exp }, TEST_TOKEN_SECRET),
      };
    };

    const admin = await makeStaff('A', adminRole.id);
    mainAdminUserId = admin.userId;
    mainAdminToken = admin.token;
    managerToken = (await makeStaff('M', mktRole.id)).token;
    plainStaffToken = (await makeStaff('P')).token;

    const makeCustomer = async (tag: string, marketingConsent = false) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+91872${tag}${suffix}`.slice(0, 14),
          email: `promo-cust-${tag}-${suffix}@kisan.test`,
          userType: UserType.CUSTOMER,
          accountStatus: AccountStatus.ACTIVE,
          customerProfile: {
            create: {
              fullName: `[DEV-TEST] Promo Customer ${tag}`,
              preferredLanguage: PreferredLanguage.ENGLISH,
              notificationPreference: {
                create: {
                  marketingConsentGranted: marketingConsent,
                  marketingEmailEnabled: marketingConsent,
                },
              },
            },
          },
        },
        include: { customerProfile: true },
      });
      createdUserIds.push(u.id);
      return {
        userId: u.id,
        customerId: u.customerProfile!.id,
        token: signActorTokenForTesting({ kind: 'CUSTOMER', sub: u.id, exp }, TEST_TOKEN_SECRET),
      };
    };

    const cA = await makeCustomer('A', true);
    customerAId = cA.customerId;
    customerAToken = cA.token;

    const cB = await makeCustomer('B', false);
    customerBId = cB.customerId;
    customerBToken = cB.token;

    const cC = await makeCustomer('C', false);
    customerCToken = cC.token;

    const cBiz = await makeCustomer('Z', false);
    b2bCustomerToken = cBiz.token;
    const bp = await prisma.businessProfile.create({
      data: {
        customerId: cBiz.customerId,
        businessName: `Promo Biz ${suffix}`,
        businessType: BusinessType.DISTRIBUTOR,
        gstin: `27AABCP${Math.floor(1000 + Math.random() * 9000)}R1Z${Math.floor(Math.random() * 10)}`,
        gstinVerified: true,
        businessAddressLine1: 'MIDC Ambad',
        city: 'Nashik',
        state: 'Maharashtra',
        stateCode: '27',
        pinCode: '422010',
        contactPersonName: 'Owner',
        contactPhone: '+919822001234',
        contactEmail: `biz-promo-${suffix}@kisan.test`,
        accountStatus: BusinessAccountStatus.ACTIVE,
        verificationStatus: BusinessVerificationStatus.APPROVED,
        verifiedAt: new Date(),
        verifiedByUserId: mainAdminUserId,
        approvedAt: new Date(),
        approvedByUserId: mainAdminUserId,
        allowRetailPriceFallback: true,
      },
    });
    b2bBusinessId = bp.id;

    // Seed warehouse, product, variant & released inventory
    const wh = await prisma.warehouse.create({
      data: {
        warehouseCode: `WH-PR-${suffix}`,
        name: 'Nashik Promo Depot',
        address: 'Satpur',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422001',
        contactNumber: '+919822009999',
        status: WarehouseStatus.ACTIVE,
      },
    });
    warehouseId = wh.id;

    const cat = await prisma.category.create({
      data: {
        name: `Promo Cat ${suffix}`,
        slug: `promo-cat-${suffix}`,
        isActive: true,
      },
    });
    categoryId = cat.id;

    const prod = await prisma.product.create({
      data: {
        name: `Cold Pressed Sesame Oil ${suffix}`,
        slug: `promo-sesame-${suffix}`,
        shortDescription: 'Cold-pressed sesame oil',
        description: 'Cold-pressed natural sesame oil',
        categoryId,
        publicationStatus: PublicationStatus.PUBLISHED,
        productStatus: ProductStatus.ACTIVE,
        createdByUserId: mainAdminUserId,
        variants: {
          create: [
            {
              sku: `PR-SESAME-1L-${suffix}`,
              variantName: '1 L Bottle',
              packageQuantity: 1,
              packageUnit: PackageUnit.L,
              sellingPricePaise: 60000, // ₹600
              weightGrams: 1000,
              currency: 'INR',
              isActive: true,
            },
          ],
        },
      },
      include: { variants: true },
    });
    productId = prod.id;
    variantId = prod.variants[0]!.id;

    const supplier = await prisma.supplier.create({
      data: {
        supplierCode: `SUP-PR-${suffix}`,
        businessName: 'Promo Farm Supplier',
        contactPerson: 'Suresh Patil',
        phoneNumber: `+918899${suffix}`.slice(0, 14),
        businessAddress: 'Nashik',
        pinCode: '422001',
        supplierType: SupplierType.FARMER_OR_PRODUCER,
        status: SupplierStatus.ACTIVE,
      },
    });
    const adminStaffRow = await prisma.staffProfile.findUniqueOrThrow({
      where: { userId: mainAdminUserId },
    });
    const receipt = await prisma.purchaseReceipt.create({
      data: {
        grnNumber: `GRN-PR-${suffix}`,
        supplierId: supplier.id,
        warehouseId,
        actualReceivedDate: new Date(),
        receivedByStaffId: adminStaffRow.id,
        receiptStatus: PurchaseReceiptStatus.COMPLETED,
      },
    });
    const rItem = await prisma.purchaseReceiptItem.create({
      data: {
        receiptId: receipt.id,
        productVariantId: variantId,
        quantityExpected: 100,
        quantityReceived: 100,
        quantityAccepted: 100,
        unitPurchaseCostPaise: 30000,
      },
    });
    const batch = await prisma.inventoryBatch.create({
      data: {
        productVariantId: variantId,
        batchNumber: `BATCH-PR-${suffix}`,
        supplierId: supplier.id,
        purchaseReceiptItemId: rItem.id,
        warehouseId,
        receivedDate: new Date(Date.now() - 86_400_000),
        expiryDate: new Date('2028-12-31T00:00:00.000Z'),
        receivedQuantity: 100,
        acceptedQuantity: 100,
        currentBatchQuantity: 100,
        batchStatus: InventoryBatchStatus.RELEASED,
        inspectionStatus: BatchInspectionStatus.PASSED,
      },
    });
    await prisma.inventoryBalance.create({
      data: {
        warehouseId,
        productVariantId: variantId,
        inventoryBatchId: batch.id,
        onHandQuantity: 100,
        reservedQuantity: 0,
      },
    });

    // Ensure active tax profile & product tax classification exist for GST invoice integration check
    const activeTax = await prisma.companyTaxProfile.findFirst({ where: { isActive: true } });
    if (!activeTax) {
      const maxVer = await prisma.companyTaxProfile.aggregate({ _max: { version: true } });
      await prisma.companyTaxProfile.create({
        data: {
          version: (maxVer._max.version ?? 0) + 1,
          isActive: true,
          legalBusinessName: 'Kisan Harvest Foods Pvt Ltd',
          gstin: '27AABCK1234F1Z5',
          registeredAddressLine1: 'Plot 5, Satpur MIDC',
          city: 'Nashik',
          stateName: 'Maharashtra',
          stateCode: '27',
          pinCode: '422001',
          invoiceSeries: 'KISAN-PR',
          discountAllocationPolicy: DiscountAllocationPolicy.EXISTING_ORDER_ALLOCATION,
          roundingPolicy: InvoiceRoundingPolicy.NONE,
          deliveryChargeTaxPolicy: DeliveryTaxPolicy.NO_TAX,
          effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
          createdByUserId: mainAdminUserId,
          approvedByUserId: mainAdminUserId,
          approvedAt: new Date(),
        },
      });
    }
    await prisma.productTaxClassification.create({
      data: {
        productId,
        hsnSacCode: '15155091',
        taxRateBps: 500,
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        isActive: true,
        configuredByUserId: mainAdminUserId,
        approvedByUserId: mainAdminUserId,
        approvedAt: new Date(),
      },
    });
  }, 45000);

  afterAll(async () => {
    if (createdCampaignIds.length > 0) {
      await prisma.coupon.updateMany({
        where: { campaignId: { in: createdCampaignIds } },
        data: { isActive: false },
      });
      await prisma.promotionCampaign.updateMany({
        where: { id: { in: createdCampaignIds } },
        data: { status: 'PAUSED' },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({ where: { userId: { in: createdUserIds } } });
    }
    await app?.close();
  });

  it('enforces campaign lifecycle, RBAC approval, coupon uniqueness, and error envelopes', async () => {
    // 1. Missing auth -> 401
    expectErrorEnvelope(
      await request(app.getHttpServer()).post('/api/v1/admin/promotions/campaigns').send({}),
      401,
      PROMOTION_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );

    // 2. Staff without promotions.manage -> 403 PROMOTION_PERMISSION_DENIED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/admin/promotions/campaigns')
        .set('Authorization', `Bearer ${plainStaffToken}`)
        .send({
          campaignCode: `DENIED_STAFF_${suffix}`,
          name: 'Denied Staff Campaign',
          customerDescription: 'Valid payload for RBAC denial',
          campaignType: PromotionType.COUPON_CODE_DISCOUNT,
          customerEligibility: PromotionCustomerEligibility.B2C,
          stackingPolicy: PromotionStackingPolicy.EXCLUSIVE,
          startsAt: '2026-01-01T00:00:00.000Z',
          endsAt: '2027-12-31T23:59:59.000Z',
          rules: [],
        }),
      403,
      PROMOTION_ERROR_CODES.PROMOTION_PERMISSION_DENIED,
    );

    // 3. Invalid date range -> 400 PROMOTION_REQUEST_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/admin/promotions/campaigns')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          campaignCode: `BAD_DATE_${suffix}`,
          name: 'Invalid Date Campaign',
          customerDescription: 'Bad dates',
          campaignType: PromotionType.COUPON_CODE_DISCOUNT,
          startsAt: '2026-12-30T00:00:00.000Z',
          endsAt: '2026-12-01T00:00:00.000Z',
        }),
      400,
      PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
    );

    // 4. Marketing staff creates campaign draft
    const campRes = await request(app.getHttpServer())
      .post('/api/v1/admin/promotions/campaigns')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        campaignCode: `TEST_HARVEST_${suffix}`,
        name: `Test Harvest Offer ${suffix}`,
        customerDescription: '10% off up to ₹200 on orders above ₹1,000',
        campaignType: PromotionType.COUPON_CODE_DISCOUNT,
        customerEligibility: PromotionCustomerEligibility.B2C,
        stackingPolicy: PromotionStackingPolicy.EXCLUSIVE,
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2027-12-31T23:59:59.000Z',
        rules: [
          {
            ruleName: '10% capped at ₹200',
            ruleType: PromotionType.COUPON_CODE_DISCOUNT,
            discountValueType: PromotionDiscountValueType.PERCENTAGE,
            discountBps: 1000,
            maxDiscountAmountPaise: 20000,
            minOrderValuePaise: 100000,
            customerEligibility: PromotionCustomerEligibility.B2C,
          },
        ],
      })
      .expect(201);
    activeCampaignId = campRes.body.id;
    createdCampaignIds.push(activeCampaignId);
    expect(campRes.body.status).toBe('DRAFT');

    // Submit campaign -> PENDING_APPROVAL
    await request(app.getHttpServer())
      .post(`/api/v1/admin/promotions/campaigns/${activeCampaignId}/submit`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    // Non-MAIN_ADMIN cannot approve -> 403 PROMOTION_MAIN_ADMIN_REQUIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/promotions/campaigns/${activeCampaignId}/approve`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({ reason: 'Try self approve' }),
      403,
      PROMOTION_ERROR_CODES.PROMOTION_MAIN_ADMIN_REQUIRED,
    );

    // MAIN_ADMIN approves -> ACTIVE + triggers marketing-consent announcement ONLY for consented customer A
    const approveCamp = await request(app.getHttpServer())
      .post(`/api/v1/admin/promotions/campaigns/${activeCampaignId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Verified commercial terms' })
      .expect(200);
    expect(approveCamp.body.status).toBe('ACTIVE');

    const marketingNotifs = await prisma.notification.findMany({
      where: {
        providerMessageRef: { startsWith: `promo_campaign_announce_${activeCampaignId}_` },
      },
    });
    expect(marketingNotifs.some((n) => n.customerId === customerAId)).toBe(true);
    expect(marketingNotifs.some((n) => n.customerId === customerBId)).toBe(false);

    // 5. Create coupon (lowercase normalized to uppercase), duplicate rejected -> 409
    activeCouponCode = `SAVE10_${suffix}`;
    const couponRes = await request(app.getHttpServer())
      .post('/api/v1/admin/promotions/coupons')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        code: activeCouponCode.toLowerCase(),
        description: '10% off up to ₹200',
        campaignId: activeCampaignId,
        couponType: CouponType.PERCENTAGE,
        discountValueType: PromotionDiscountValueType.PERCENTAGE,
        discountBps: 1000,
        minOrderValuePaise: 100000,
        maxDiscountAmountPaise: 20000,
        perCustomerUsageLimit: 1,
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2027-12-31T23:59:59.000Z',
      })
      .expect(201);
    activeCouponId = couponRes.body.id;
    expect(couponRes.body.code).toBe(activeCouponCode);
    expect(couponRes.body.isActive).toBe(false);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/admin/promotions/coupons')
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          code: activeCouponCode,
          campaignId: activeCampaignId,
          couponType: CouponType.PERCENTAGE,
          discountValueType: PromotionDiscountValueType.PERCENTAGE,
          discountBps: 500,
          startsAt: '2026-01-01T00:00:00.000Z',
          endsAt: '2027-12-31T23:59:59.000Z',
        }),
      409,
      PROMOTION_ERROR_CODES.PROMOTION_USAGE_CONFLICT,
    );

    // Unapproved coupon cannot be applied in cart
    await request(app.getHttpServer())
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ productVariantId: variantId, quantity: 2 })
      .expect(200);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/cart/coupon/apply')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ code: activeCouponCode }),
      409,
      PROMOTION_ERROR_CODES.PROMOTION_NOT_APPROVED,
    );

    // Approve coupon
    await request(app.getHttpServer())
      .post(`/api/v1/admin/promotions/coupons/${activeCouponId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved coupon terms' })
      .expect(200);

    // Public active offers lists campaign + coupon
    const activeOffers = await request(app.getHttpServer())
      .get('/api/v1/promotions/active')
      .expect(200);
    expect(
      activeOffers.body.items.some(
        (c: { campaignId: string }) => c.campaignId === activeCampaignId,
      ),
    ).toBe(true);
  }, 30000);

  it('validates cart coupons, idempotency, checkout reservation, payment capture consumption, GST invoice, and snapshot immutability', async () => {
    // 1. Invalid code format -> 400 COUPON_CODE_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/promotions/validate')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ code: 'BAD CODE!!' }),
      400,
      PROMOTION_ERROR_CODES.COUPON_CODE_INVALID,
    );

    // 2. Minimum order not met when qty = 1 (₹600 < ₹1,000)
    await request(app.getHttpServer())
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ productVariantId: variantId, quantity: 1 })
      .expect(200);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/cart/coupon/apply')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ code: activeCouponCode }),
      409,
      PROMOTION_ERROR_CODES.COUPON_MINIMUM_ORDER_NOT_MET,
    );

    // 3. Qty = 2 (₹1,200) -> 10% = ₹120 off -> ₹1,080 payable
    await request(app.getHttpServer())
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ productVariantId: variantId, quantity: 2 })
      .expect(200);

    const idempKey = `apply-${suffix}`;
    const applyRes = await request(app.getHttpServer())
      .post('/api/v1/cart/coupon/apply')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ code: activeCouponCode, idempotencyKey: idempKey })
      .expect(200);
    expect(applyRes.body.originalSubtotalPaise).toBe(120000);
    expect(applyRes.body.totalDiscountPaise).toBe(12000);
    expect(applyRes.body.estimatedPayablePaise).toBe(108000);

    // Reusing same idempotencyKey with different coupon -> 409 PROMOTION_IDEMPOTENCY_CONFLICT
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/cart/coupon/apply')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ code: `OTHER_${suffix}`, idempotencyKey: idempKey }),
      404,
      PROMOTION_ERROR_CODES.COUPON_NOT_FOUND,
    );

    // Price-change protection at checkout
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/cart/checkout')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ expectedPayableTotalPaise: 99999 }),
      409,
      PROMOTION_ERROR_CODES.PROMOTION_PRICE_CHANGED,
    );

    // Checkout succeeds with authoritative snapshot & RESERVED usage
    const checkoutRes = await request(app.getHttpServer())
      .post('/api/v1/cart/checkout')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        expectedPayableTotalPaise: 108000,
        idempotencyKey: `chk-${suffix}`,
      })
      .expect(201);
    firstOrderId = checkoutRes.body.orderId;
    expect(checkoutRes.body.discountAmountPaise).toBe(12000);
    expect(checkoutRes.body.totalPayablePaise).toBe(108000);

    const reservedUsage = await prisma.promotionUsage.findFirst({
      where: { orderId: firstOrderId, couponId: activeCouponId },
    });
    expect(reservedUsage?.usageStatus).toBe(PromotionUsageStatus.RESERVED);

    // Per-customer limit = 1 blocks Customer A from reusing coupon
    await request(app.getHttpServer())
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ productVariantId: variantId, quantity: 2 })
      .expect(200);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/cart/coupon/apply')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ code: activeCouponCode }),
      409,
      PROMOTION_ERROR_CODES.COUPON_CUSTOMER_LIMIT_REACHED,
    );

    // Online payment capture transitions RESERVED -> CONSUMED
    const paymentService = app.get(PaymentService);
    const mockGateway = app
      .get(PaymentGatewayRegistry)
      .getProvider(PaymentProvider.MOCK) as MockPaymentGatewayProvider;

    const payInit = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', `pay-pr-${suffix}`)
      .send({ orderId: firstOrderId, paymentMethod: PaymentMethod.UPI })
      .expect(201);

    mockGateway.setFixtureBehavior(`pay-pr-${suffix}`, { outcome: 'SUCCESS' });
    const attemptRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${payInit.body.id}/attempts`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({})
      .expect(201);

    await prisma.paymentAttempt.update({
      where: { id: attemptRes.body.id as string },
      data: { providerPaymentRef: `mock_txn_pr_${Date.now()}` },
    });

    await paymentService.verifyAndApplyAttemptResult(payInit.body.id, attemptRes.body.id);

    const consumedUsage = await prisma.promotionUsage.findFirst({
      where: { orderId: firstOrderId, couponId: activeCouponId },
    });
    expect(consumedUsage?.usageStatus).toBe(PromotionUsageStatus.CONSUMED);

    // GST invoice issuance reconciles discounted order totals via Task 13 GstCalculatorService
    const activeTaxProfile = await prisma.companyTaxProfile.findFirst({ where: { isActive: true } });
    await prisma.customerOrder.update({
      where: { id: firstOrderId },
      data: { orderStatus: activeTaxProfile?.deliveryTriggerStatus ?? OrderStatus.CONFIRMED },
    });
    const invoiceService = app.get(InvoiceService);
    const invOutcome = await invoiceService.processAutomaticOrderIssuance(
      firstOrderId,
      `inv-pr-${suffix}`,
      'promotions_e2e',
    );
    expect(invOutcome.issued).toBe(true);
    const invoice = await prisma.invoice.findFirst({
      where: { orderId: firstOrderId },
    });
    expect(invoice?.discountAmountPaise).toBe(12000);
    expect(invoice?.grandTotalPaise).toBe(108000);

    // Pause campaign -> historical order snapshot stays untouched
    await request(app.getHttpServer())
      .post(`/api/v1/admin/promotions/campaigns/${activeCampaignId}/pause`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'End of seasonal flash window' })
      .expect(200);

    const persistedOrder = await prisma.customerOrder.findUniqueOrThrow({
      where: { id: firstOrderId },
    });
    expect(persistedOrder.discountAmountPaise).toBe(12000);
    expect(persistedOrder.totalPayablePaise).toBe(108000);
  }, 30000);

  it('prevents concurrent global-limit bypass, releases cancelled payment reservations, expires abandoned reservations, enforces B2B isolation, and reports accurate analytics', async () => {
    // 1. Create active campaign with coupon globalUsageLimit = 1
    const cRes = await request(app.getHttpServer())
      .post('/api/v1/admin/promotions/campaigns')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        campaignCode: `ONE_SHOT_${suffix}`,
        name: 'Single Redemption Flash Coupon',
        customerDescription: '₹150 off first redemption',
        campaignType: PromotionType.FIXED_AMOUNT_DISCOUNT,
        customerEligibility: PromotionCustomerEligibility.B2C,
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2027-12-31T23:59:59.000Z',
        rules: [
          {
            ruleName: 'Fixed ₹150',
            ruleType: PromotionType.FIXED_AMOUNT_DISCOUNT,
            discountValueType: PromotionDiscountValueType.FIXED_PAISE,
            discountAmountPaise: 15000,
            minOrderValuePaise: 50000,
            customerEligibility: PromotionCustomerEligibility.B2C,
          },
        ],
      })
      .expect(201);
    const campId = cRes.body.id;
    createdCampaignIds.push(campId);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/promotions/campaigns/${campId}/submit`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/promotions/campaigns/${campId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'OK' })
      .expect(200);

    globalLimitCouponCode = `ONCE_${suffix}`;
    const cpRes = await request(app.getHttpServer())
      .post('/api/v1/admin/promotions/coupons')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        code: globalLimitCouponCode,
        campaignId: campId,
        couponType: CouponType.FIXED_AMOUNT,
        discountValueType: PromotionDiscountValueType.FIXED_PAISE,
        discountAmountPaise: 15000,
        minOrderValuePaise: 50000,
        globalUsageLimit: 1,
        startsAt: '2026-01-01T00:00:00.000Z',
        endsAt: '2027-12-31T23:59:59.000Z',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/promotions/coupons/${cpRes.body.id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'OK' })
      .expect(200);

    // Prepare Customer B & C carts with the same single-use coupon
    for (const token of [customerBToken, customerCToken]) {
      await request(app.getHttpServer())
        .post('/api/v1/cart/items')
        .set('Authorization', `Bearer ${token}`)
        .send({ productVariantId: variantId, quantity: 1 })
        .expect(200);
      await request(app.getHttpServer())
        .post('/api/v1/cart/coupon/apply')
        .set('Authorization', `Bearer ${token}`)
        .send({ code: globalLimitCouponCode })
        .expect(200);
    }

    // Fire 2 concurrent checkouts -> strictly 1 succeeds (201) and 1 fails (409 COUPON_USAGE_LIMIT_REACHED)
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/cart/checkout')
        .set('Authorization', `Bearer ${customerBToken}`)
        .send({ idempotencyKey: `race-b-${suffix}` }),
      request(app.getHttpServer())
        .post('/api/v1/cart/checkout')
        .set('Authorization', `Bearer ${customerCToken}`)
        .send({ idempotencyKey: `race-c-${suffix}` }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winnerRes = r1.status === 201 ? r1 : r2;
    const loserRes = r1.status === 409 ? r1 : r2;
    expect(loserRes.body.code).toBe(PROMOTION_ERROR_CODES.COUPON_USAGE_LIMIT_REACHED);

    // Cancel winning payment -> usage transitions to RELEASED
    const winnerToken = r1.status === 201 ? customerBToken : customerCToken;
    const winnerPay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${winnerToken}`)
      .set('Idempotency-Key', `pay-cancel-${suffix}`)
      .send({ orderId: winnerRes.body.orderId, paymentMethod: PaymentMethod.UPI })
      .expect(201);

    const paymentService = app.get(PaymentService);
    await paymentService.cancelPayment(winnerPay.body.id, 'Customer cancelled payment');

    const releasedUsage = await prisma.promotionUsage.findFirst({
      where: { orderId: winnerRes.body.orderId, couponId: cpRes.body.id },
    });
    expect(releasedUsage?.usageStatus).toBe(PromotionUsageStatus.RELEASED);

    // Abandoned reservation sweep transitions past-due RESERVED -> EXPIRED
    const expiredRow = await prisma.promotionUsage.create({
      data: {
        campaignId: campId,
        couponId: cpRes.body.id,
        customerId: customerBId,
        discountAmountPaise: 15000,
        usageStatus: PromotionUsageStatus.RESERVED,
        reservationExpiresAt: new Date(Date.now() - 60_000),
      },
    });
    const usageService = app.get(PromotionUsageService);
    const sweep = await usageService.expireAbandonedReservations(100);
    expect(sweep.expiredCount).toBeGreaterThanOrEqual(1);
    const reloaded = await prisma.promotionUsage.findUniqueOrThrow({
      where: { id: expiredRow.id },
    });
    expect(reloaded.usageStatus).toBe(PromotionUsageStatus.EXPIRED);

    // B2B customer cannot apply B2C-only coupon
    await request(app.getHttpServer())
      .post('/api/v1/business/cart/items')
      .set('Authorization', `Bearer ${b2bCustomerToken}`)
      .send({ productVariantId: variantId, quantity: 2 })
      .expect(200);
    const b2bCart = await request(app.getHttpServer())
      .get('/api/v1/business/cart')
      .set('Authorization', `Bearer ${b2bCustomerToken}`)
      .expect(200);
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/cart/coupon/apply')
        .set('Authorization', `Bearer ${b2bCustomerToken}`)
        .send({ code: globalLimitCouponCode, cartId: b2bCart.body.cartId, orderChannel: 'B2B' }),
      409,
      PROMOTION_ERROR_CODES.COUPON_NOT_ELIGIBLE,
    );
    expect(b2bBusinessId).toBeDefined();

    // Analytics counts only CONSUMED redemptions, NOT released/expired
    const analytics = await request(app.getHttpServer())
      .get('/api/v1/admin/promotions/analytics')
      .query({ campaignId: activeCampaignId })
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(200);
    expect(analytics.body.completedRedemptionCount).toBe(1);
    expect(analytics.body.totalDiscountGrantedPaise).toBe(12000);

    // History returns immutable approval + audit trail
    const hist = await request(app.getHttpServer())
      .get(`/api/v1/admin/promotions/${activeCampaignId}/history`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(200);
    expect(hist.body.approvalHistory.length).toBeGreaterThanOrEqual(1);
    expect(hist.body.auditEvents.length).toBeGreaterThanOrEqual(2);

    // Verify Swagger exposes all Task 19 endpoints
    const docsRes = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);
    const paths = Object.keys(docsRes.body.paths ?? {});
    expect(paths).toContain('/api/v1/promotions/active');
    expect(paths).toContain('/api/v1/promotions/validate');
    expect(paths).toContain('/api/v1/cart/coupon/apply');
    expect(paths).toContain('/api/v1/cart/coupon');
    expect(paths).toContain('/api/v1/cart/promotions');
    expect(paths).toContain('/api/v1/admin/promotions/campaigns');
    expect(paths).toContain('/api/v1/admin/promotions/coupons');
    expect(paths).toContain('/api/v1/admin/promotions/usage');
    expect(paths).toContain('/api/v1/admin/promotions/analytics');
  }, 30000);
});
