import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { AUTH_ERROR_CODES } from '../src/common/auth/auth-errors';
import { signActorTokenForTesting } from '../src/common/auth/hmac-actor-token.verifier';
import { PrismaService } from '../src/database/prisma.service';
import {
  AccountStatus,
  ApprovalStatus,
  BatchInspectionStatus,
  BusinessAccountStatus,
  BusinessDocumentReviewStatus,
  BusinessDocumentType,
  BusinessType,
  BusinessVerificationStatus,
  DeliveryTaxPolicy,
  DiscountAllocationPolicy,
  FulfilmentExecutionType,
  FulfilmentType,
  InventoryBatchStatus,
  InvoiceRoundingPolicy,
  InvoiceType,
  OrderChannel,
  OrderStatus,
  PackageUnit,
  PaymentMethod,
  PaymentProvider,
  PreferredLanguage,
  ProductStatus,
  PublicationStatus,
  PurchaseReceiptStatus,
  RoleCode,
  StaffStatus,
  SupplierStatus,
  SupplierType,
  UserType,
  WarehouseStatus,
} from '../src/generated/prisma/client';
import { BUSINESS_ERROR_CODES } from '../src/modules/business/business-errors';
import { BusinessApplicationReviewDecision } from '../src/modules/business/dto/business.dto';
import { MockPaymentGatewayProvider } from '../src/modules/payments/gateway/mock-payment-gateway.provider';
import { PaymentGatewayRegistry } from '../src/modules/payments/gateway/payment-gateway.registry';
import { PaymentService } from '../src/modules/payments/payment.service';

const TEST_TOKEN_SECRET = 'kisan-test-actor-signing-secret-123456';

describe('Task 18 B2B Business Ordering & Wholesale Pricing System (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const createdTierIds: string[] = [];
  const createdRuleIds: string[] = [];
  const createdCategoryCodes: string[] = [];
  const createdServiceRuleIds: string[] = [];
  const createdSlotIds: string[] = [];

  let mainAdminToken = '';
  let mainAdminUserId = '';
  let reviewerStaffToken = '';
  let plainStaffToken = '';
  let customerAToken = '';
  let customerBToken = '';
  let gstinA = '';

  let warehouseId = '';
  let categoryAllowedId = '';
  let categoryRestrictedId = '';
  let productId = '';
  let variant1KgId = '';
  let variant500gId = '';
  let restrictedVariantId = '';

  let businessAId = '';
  let businessBId = '';
  let docGstId = '';
  let distributorTierId = '';
  let distributorRule1To9Id = '';
  let distributorRule10To24Id = '';
  let distributorRule500gId = '';
  let confirmedB2bOrderId = '';
  let createdSlotId = '';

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
    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    // Seed B2B + Payment + Invoice + Fulfilment permissions cleanly
    const permIdentifiers = [
      'business.applications.read',
      'business.applications.review',
      'business.profile.read',
      'business.profile.manage',
      'business.documents.read',
      'business.documents.review',
      'business.pricing.read',
      'business.pricing.manage',
      'business.orders.read',
      'business.orders.manage',
      'invoices.generate',
      'invoices.read',
      'tax-config.manage',
      'fulfilment.configuration.manage',
      'fulfilment.manage',
    ];

    const perms: Array<{ id: string; identifier: string }> = [];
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
          isFinancial: identifier.includes('pricing'),
        },
      });
      perms.push(p);
    }

    const mainAdminRole = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: { code: RoleCode.MAIN_ADMIN, name: 'Main Admin' },
    });
    const opsRole = await prisma.role.upsert({
      where: { code: RoleCode.OPERATIONS_MANAGER },
      update: {},
      create: { code: RoleCode.OPERATIONS_MANAGER, name: 'Operations Manager' },
    });
    const marketingRole = await prisma.role.upsert({
      where: { code: RoleCode.MARKETING_STAFF },
      update: {},
      create: { code: RoleCode.MARKETING_STAFF, name: 'Marketing Staff' },
    });

    for (const p of perms) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: mainAdminRole.id, permissionId: p.id } },
        update: {},
        create: { roleId: mainAdminRole.id, permissionId: p.id },
      });
    }
    for (const p of perms.filter((x) =>
      [
        'business.applications.read',
        'business.applications.review',
        'business.documents.read',
        'business.documents.review',
        'business.pricing.read',
        'business.pricing.manage',
      ].includes(x.identifier),
    )) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: opsRole.id, permissionId: p.id } },
        update: {},
        create: { roleId: opsRole.id, permissionId: p.id },
      });
    }

    const makeStaff = async (tag: string, roleId: string) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+91861${tag}${suffix}`.slice(0, 14),
          email: `b2b-staff-${tag}-${suffix}@kisan.test`,
          userType: UserType.STAFF,
          accountStatus: AccountStatus.ACTIVE,
          staffProfile: {
            create: {
              fullName: `[DEV-TEST] B2B Staff ${tag}`,
              employeeRef: `EMP-B2B-${tag}-${suffix}`,
              department: 'B2B',
              staffStatus: StaffStatus.ACTIVE,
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

    const ma = await makeStaff('MA', mainAdminRole.id);
    mainAdminUserId = ma.userId;
    mainAdminToken = ma.token;
    reviewerStaffToken = (await makeStaff('OPS', opsRole.id)).token;
    plainStaffToken = (await makeStaff('MKT', marketingRole.id)).token;

    const makeCustomer = async (tag: string) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+91862${tag}${suffix}`.slice(0, 14),
          email: `b2b-cust-${tag}-${suffix}@kisan.test`,
          userType: UserType.CUSTOMER,
          accountStatus: AccountStatus.ACTIVE,
          customerProfile: {
            create: {
              fullName: `[DEV-TEST] B2B Customer ${tag}`,
              preferredLanguage: PreferredLanguage.ENGLISH,
            },
          },
        },
        include: { customerProfile: true },
      });
      createdUserIds.push(u.id);
      return {
        customerId: u.customerProfile!.id,
        token: signActorTokenForTesting({ kind: 'CUSTOMER', sub: u.id, exp }, TEST_TOKEN_SECRET),
      };
    };

    const custA = await makeCustomer('A');
    customerAToken = custA.token;

    const custB = await makeCustomer('B');
    customerBToken = custB.token;
    gstinA = `27AABCU${Math.floor(1000 + Math.random() * 9000)}R1Z${Math.floor(Math.random() * 10)}`;

    // Seed warehouse, categories, products, variants & released FEFO inventory
    const wh = await prisma.warehouse.create({
      data: {
        warehouseCode: `WH-B2B-${suffix}`,
        name: 'Nashik B2B Depot',
        address: 'MIDC Satpur',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422001',
        contactNumber: '+919822001100',
        status: WarehouseStatus.ACTIVE,
      },
    });
    warehouseId = wh.id;

    const catAllowed = await prisma.category.create({
      data: {
        name: `B2B Staples ${suffix}`,
        slug: `b2b-staples-${suffix}`,
        isActive: true,
      },
    });
    categoryAllowedId = catAllowed.id;

    const catRestricted = await prisma.category.create({
      data: {
        name: `Restricted Retail Only ${suffix}`,
        slug: `restricted-retail-${suffix}`,
        isActive: true,
      },
    });
    categoryRestrictedId = catRestricted.id;

    const prod = await prisma.product.create({
      data: {
        name: `Organic Groundnut Oil ${suffix}`,
        slug: `b2b-oil-${suffix}`,
        shortDescription: 'Cold-pressed groundnut oil',
        description: 'Pure unrefined cold-pressed groundnut oil',
        categoryId: categoryAllowedId,
        publicationStatus: PublicationStatus.PUBLISHED,
        productStatus: ProductStatus.ACTIVE,
        createdByUserId: mainAdminUserId,
        variants: {
          create: [
            {
              sku: `B2B-OIL-1KG-${suffix}`,
              variantName: '1 KG Tin',
              packageQuantity: 1,
              packageUnit: PackageUnit.KG,
              sellingPricePaise: 55000,
              weightGrams: 1000,
              currency: 'INR',
              isActive: true,
            },
            {
              sku: `B2B-OIL-500G-${suffix}`,
              variantName: '500 G Pouch',
              packageQuantity: 500,
              packageUnit: PackageUnit.G,
              sellingPricePaise: 30000,
              weightGrams: 500,
              currency: 'INR',
              isActive: true,
            },
          ],
        },
      },
      include: { variants: true },
    });
    productId = prod.id;
    variant1KgId = prod.variants.find((v) => v.packageUnit === PackageUnit.KG)!.id;
    variant500gId = prod.variants.find((v) => v.packageUnit === PackageUnit.G)!.id;

    const restProd = await prisma.product.create({
      data: {
        name: `Retail Sample Pack ${suffix}`,
        slug: `b2b-rest-${suffix}`,
        shortDescription: 'Retail sample pack',
        description: 'Retail-only sample pack',
        categoryId: categoryRestrictedId,
        publicationStatus: PublicationStatus.PUBLISHED,
        productStatus: ProductStatus.ACTIVE,
        createdByUserId: mainAdminUserId,
        variants: {
          create: {
            sku: `B2B-REST-${suffix}`,
            variantName: '100 G Pack',
            packageQuantity: 100,
            packageUnit: PackageUnit.G,
            sellingPricePaise: 10000,
            weightGrams: 100,
            currency: 'INR',
            isActive: true,
          },
        },
      },
      include: { variants: true },
    });
    restrictedVariantId = restProd.variants[0]!.id;

    const supplier = await prisma.supplier.create({
      data: {
        supplierCode: `SUP-B2B-${suffix}`,
        businessName: 'Nashik Mills',
        contactPerson: 'Suresh Patil',
        phoneNumber: '+919822001100',
        businessAddress: 'MIDC Satpur, Nashik',
        pinCode: '422001',
        supplierType: SupplierType.FARMER_OR_PRODUCER,
        status: SupplierStatus.ACTIVE,
      },
    });
    const maStaffRow = await prisma.staffProfile.findUniqueOrThrow({
      where: { userId: mainAdminUserId },
    });
    const receipt = await prisma.purchaseReceipt.create({
      data: {
        grnNumber: `GRN-B2B-${suffix}`,
        supplierId: supplier.id,
        warehouseId: wh.id,
        actualReceivedDate: new Date(),
        receivedByStaffId: maStaffRow.id,
        receiptStatus: PurchaseReceiptStatus.COMPLETED,
      },
    });

    const seedBatchStock = async (variantId: string, qty: number, tag: string) => {
      const rItem = await prisma.purchaseReceiptItem.create({
        data: {
          receiptId: receipt.id,
          productVariantId: variantId,
          quantityExpected: qty,
          quantityReceived: qty,
          quantityAccepted: qty,
          unitPurchaseCostPaise: 25000,
        },
      });
      const batch = await prisma.inventoryBatch.create({
        data: {
          batchNumber: `B-B2B-${tag}-${suffix}`,
          productVariantId: variantId,
          supplierId: supplier.id,
          purchaseReceiptItemId: rItem.id,
          warehouseId: wh.id,
          receivedDate: new Date(Date.now() - 86_400_000),
          expiryDate: new Date(Date.now() + 90 * 86_400_000),
          receivedQuantity: qty,
          acceptedQuantity: qty,
          currentBatchQuantity: qty,
          batchStatus: InventoryBatchStatus.RELEASED,
          inspectionStatus: BatchInspectionStatus.PASSED,
        },
      });
      await prisma.inventoryBalance.create({
        data: {
          productVariantId: variantId,
          warehouseId: wh.id,
          inventoryBatchId: batch.id,
          onHandQuantity: qty,
          reservedQuantity: 0,
        },
      });
    };

    await seedBatchStock(variant1KgId, 60, '1KG');
    await seedBatchStock(variant500gId, 12, '500G');

    // Ensure an active CompanyTaxProfile & ProductTaxClassification exist for B2B GST invoice integration test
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
          invoiceSeries: 'KISAN-B2B',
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
        hsnSacCode: '15089091',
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
    if (createdRuleIds.length > 0) {
      await prisma.businessVariantPriceTier.updateMany({
        where: { id: { in: createdRuleIds } },
        data: { isActive: false },
      });
    }
    if (createdTierIds.length > 0) {
      await prisma.businessPricingTier.updateMany({
        where: { id: { in: createdTierIds } },
        data: { isActive: false },
      });
    }
    if (createdCategoryCodes.length > 0) {
      await prisma.businessCategoryConfig.updateMany({
        where: { code: { in: createdCategoryCodes } },
        data: { isActive: false },
      });
    }
    if (createdServiceRuleIds.length > 0) {
      await prisma.serviceabilityRule.updateMany({
        where: { id: { in: createdServiceRuleIds } },
        data: { isActive: false },
      });
    }
    if (createdSlotIds.length > 0) {
      await prisma.deliverySlot.updateMany({
        where: { id: { in: createdSlotIds } },
        data: { isActive: false },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({ where: { userId: { in: createdUserIds } } });
    }
    await app?.close();
  });

  it('handles business registration, configurable document requirements, MinIO private uploads, replacement, and review RBAC', async () => {
    // 1. Missing auth -> 401
    expectErrorEnvelope(
      await request(app.getHttpServer()).get('/api/v1/business/profile'),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );

    // 2. Non-MAIN_ADMIN cannot configure business categories -> 403 BUSINESS_MAIN_ADMIN_REQUIRED
    const catCode = `DIST_${Date.now().toString().slice(-4)}`;
    createdCategoryCodes.push(catCode);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .put(`/api/v1/admin/business/categories/${catCode}`)
        .set('Authorization', `Bearer ${reviewerStaffToken}`)
        .send({
          displayName: 'Authorized Distributor',
          businessType: BusinessType.DISTRIBUTOR,
          requiredDocumentTypes: [
            BusinessDocumentType.GST_REGISTRATION_CERTIFICATE,
            BusinessDocumentType.BUSINESS_REGISTRATION_CERTIFICATE,
          ],
        }),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_MAIN_ADMIN_REQUIRED,
    );

    await request(app.getHttpServer())
      .put(`/api/v1/admin/business/categories/${catCode}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        displayName: 'Authorized Distributor',
        businessType: BusinessType.DISTRIBUTOR,
        requiredDocumentTypes: [
          BusinessDocumentType.GST_REGISTRATION_CERTIFICATE,
          BusinessDocumentType.BUSINESS_REGISTRATION_CERTIFICATE,
        ],
      })
      .expect(200);

    // 3. Missing mandatory fields -> 400 BUSINESS_REQUEST_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/applications')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ businessName: 'Incomplete' }),
      400,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
    );

    // 4. Create Customer A distributor draft (submitForReview: false)
    const appRes = await request(app.getHttpServer())
      .post('/api/v1/business/applications')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        businessName: 'Sahyadri Agro Distributors Pvt Ltd',
        displayName: 'Sahyadri Agro B2B',
        businessType: BusinessType.DISTRIBUTOR,
        businessCategoryCode: catCode,
        gstin: gstinA,
        businessAddressLine1: 'Plot 88, Ambad MIDC',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422001',
        contactPersonName: 'Ramesh Patil',
        contactPhone: '+919822112233',
        contactEmail: 'ramesh@sahyadri.test',
        submitForReview: false,
      })
      .expect(201);
    businessAId = appRes.body.id;
    expect(appRes.body.verificationStatus).toBe(BusinessVerificationStatus.DRAFT);
    expect(appRes.body.gstinVerified).toBe(false);

    // 5. Attempting to submit without required docs -> 409 BUSINESS_APPLICATION_NOT_ELIGIBLE
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/applications/submit')
        .set('Authorization', `Bearer ${customerAToken}`),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_APPLICATION_NOT_ELIGIBLE,
    );

    // 6. Fake PDF signature rejected -> 400 BUSINESS_REQUEST_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/documents')
        .set('Authorization', `Bearer ${customerAToken}`)
        .field('documentType', BusinessDocumentType.GST_REGISTRATION_CERTIFICATE)
        .attach('file', Buffer.from('not-a-pdf', 'ascii'), {
          filename: 'fake.pdf',
          contentType: 'application/pdf',
        }),
      400,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
    );

    // 7. Upload valid GST certificate & Business Registration certificate to private MinIO
    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii');
    const up1 = await request(app.getHttpServer())
      .post('/api/v1/business/documents')
      .set('Authorization', `Bearer ${customerAToken}`)
      .field('documentType', BusinessDocumentType.GST_REGISTRATION_CERTIFICATE)
      .attach('file', validPdf, { filename: 'gst-v1.pdf', contentType: 'application/pdf' })
      .expect(201);
    expect(up1.body.version).toBe(1);
    expect(up1.body.sha256Checksum).toMatch(/^[0-9a-f]{64}$/);

    // Replace GST certificate -> version=2 & v1 superseded
    const validPdf2 = Buffer.from('%PDF-1.4\n%v2\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii');
    const up2 = await request(app.getHttpServer())
      .post('/api/v1/business/documents')
      .set('Authorization', `Bearer ${customerAToken}`)
      .field('documentType', BusinessDocumentType.GST_REGISTRATION_CERTIFICATE)
      .field('replacesDocumentId', up1.body.id)
      .attach('file', validPdf2, { filename: 'gst-v2.pdf', contentType: 'application/pdf' })
      .expect(201);
    expect(up2.body.version).toBe(2);
    expect(up2.body.replacesDocumentId).toBe(up1.body.id);
    docGstId = up2.body.id;

    await request(app.getHttpServer())
      .post('/api/v1/business/documents')
      .set('Authorization', `Bearer ${customerAToken}`)
      .field('documentType', BusinessDocumentType.BUSINESS_REGISTRATION_CERTIFICATE)
      .attach('file', validPdf, { filename: 'biz-reg.pdf', contentType: 'application/pdf' })
      .expect(201);

    // Download own document succeeds; Customer B gets 404
    await request(app.getHttpServer())
      .get(`/api/v1/business/documents/${docGstId}/download`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/business/documents/${docGstId}/download`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      BUSINESS_ERROR_CODES.BUSINESS_DOCUMENT_NOT_FOUND,
    );

    // 8. Customer A submits application -> UNDER_REVIEW; Customer B cannot access wholesale yet
    const submitRes = await request(app.getHttpServer())
      .post('/api/v1/business/applications/submit')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(submitRes.body.verificationStatus).toBe(BusinessVerificationStatus.UNDER_REVIEW);

    // Unapproved Business A blocked from wholesale catalogue -> 403 BUSINESS_APPROVAL_REQUIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/business/catalogue')
        .set('Authorization', `Bearer ${customerAToken}`),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_APPROVAL_REQUIRED,
    );

    // 9. Unauthorized approval attempts (customer & plain staff without permission) -> 403
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/business/applications/${businessAId}/review`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ decision: BusinessApplicationReviewDecision.APPROVED }),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/business/applications/${businessAId}/review`)
        .set('Authorization', `Bearer ${plainStaffToken}`)
        .send({ decision: BusinessApplicationReviewDecision.APPROVED }),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
    );

    // 10. Reviewer requests ADDITIONAL_INFORMATION_REQUIRED (missing reason -> 400; with reason -> 200)
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/business/applications/${businessAId}/review`)
        .set('Authorization', `Bearer ${reviewerStaffToken}`)
        .send({ decision: BusinessApplicationReviewDecision.ADDITIONAL_INFORMATION_REQUIRED }),
      400,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
    );

    const infoReqRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/business/applications/${businessAId}/review`)
      .set('Authorization', `Bearer ${reviewerStaffToken}`)
      .send({
        decision: BusinessApplicationReviewDecision.ADDITIONAL_INFORMATION_REQUIRED,
        reason: 'Please confirm warehouse contact person',
      })
      .expect(200);
    expect(infoReqRes.body.verificationStatus).toBe(
      BusinessVerificationStatus.ADDITIONAL_INFORMATION_REQUIRED,
    );

    // Customer updates & resubmits -> UNDER_REVIEW
    await request(app.getHttpServer())
      .patch('/api/v1/business/profile')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ displayName: 'Sahyadri Agro Wholesale' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/api/v1/business/applications/submit')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    // Review document & approve Business A with verified GSTIN
    const docReview = await request(app.getHttpServer())
      .post(`/api/v1/admin/business/documents/${docGstId}/review`)
      .set('Authorization', `Bearer ${reviewerStaffToken}`)
      .send({ decision: 'APPROVED', reason: 'GST certificate matches registered entity' })
      .expect(200);
    expect(docReview.body.reviewStatus).toBe(BusinessDocumentReviewStatus.APPROVED);

    const approvedRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/business/applications/${businessAId}/review`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        decision: BusinessApplicationReviewDecision.APPROVED,
        reason: 'Business information and required documents reviewed',
        gstinVerified: true,
        gstRegistrationType: 'REGULAR',
      })
      .expect(200);
    expect(approvedRes.body.verificationStatus).toBe(BusinessVerificationStatus.APPROVED);
    expect(approvedRes.body.accountStatus).toBe(BusinessAccountStatus.ACTIVE);
    expect(approvedRes.body.gstinVerified).toBe(true);

    // Also create Customer B draft business (unapproved, for authorization & rejection tests)
    const appB = await request(app.getHttpServer())
      .post('/api/v1/business/applications')
      .set('Authorization', `Bearer ${customerBToken}`)
      .send({
        businessName: 'Unapproved Retail Co',
        businessType: BusinessType.RETAIL_STORE,
        businessAddressLine1: '10 Market Road',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422001',
        contactPersonName: 'Sunita',
        contactPhone: '+919822445566',
        submitForReview: false,
      })
      .expect(201);
    businessBId = appB.body.id;

    // Customer B submits & reviewer rejects with mandatory reason
    await request(app.getHttpServer())
      .post('/api/v1/business/applications/submit')
      .set('Authorization', `Bearer ${customerBToken}`)
      .expect(200);

    const rejB = await request(app.getHttpServer())
      .post(`/api/v1/admin/business/applications/${businessBId}/review`)
      .set('Authorization', `Bearer ${reviewerStaffToken}`)
      .send({
        decision: BusinessApplicationReviewDecision.REJECTED,
        reason: 'Incomplete registration records',
      })
      .expect(200);
    expect(rejB.body.verificationStatus).toBe(BusinessVerificationStatus.REJECTED);
  }, 30000);

  it('enforces wholesale pricing approval workflow, variant breakpoints, commercial controls, and B2B checkout concurrency/tampering', async () => {
    // 1. Create pricing tier
    const tierCode = `DISTRIBUTOR_${Date.now().toString().slice(-4)}`;
    const tierRes = await request(app.getHttpServer())
      .post('/api/v1/admin/business/pricing-tiers')
      .set('Authorization', `Bearer ${reviewerStaffToken}`)
      .send({
        tierCode,
        tierName: 'Distributor Wholesale Tier',
        applicableBusinessCategories: ['DISTRIBUTOR'],
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      .expect(201);
    distributorTierId = tierRes.body.id;
    createdTierIds.push(distributorTierId);

    // 2. Propose wholesale rules for Variant 1KG (1-9: 50000, 10-24: 47500) & independent Variant 500G (1+: 26000)
    const proposeRule = async (
      variantId: string,
      minQ: number,
      maxQ: number | null,
      price: number,
      effTo?: string,
    ) => {
      const r = await request(app.getHttpServer())
        .post('/api/v1/admin/business/pricing-rules')
        .set('Authorization', `Bearer ${reviewerStaffToken}`)
        .send({
          pricingTierId: distributorTierId,
          productVariantId: variantId,
          minQuantity: minQ,
          maxQuantity: maxQ,
          unitPricePaise: price,
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          ...(effTo ? { effectiveTo: effTo } : {}),
          changeReason: `B2B tier proposal ${minQ}-${maxQ ?? '+'}`,
        })
        .expect(201);
      createdRuleIds.push(r.body.id);
      return r.body;
    };

    const r1 = await proposeRule(variant1KgId, 1, 9, 50000);
    const r2 = await proposeRule(variant1KgId, 10, 24, 47500);
    const r500 = await proposeRule(variant500gId, 1, null, 26000);
    const rReject = await proposeRule(variant1KgId, 25, 49, 44000);
    distributorRule1To9Id = r1.id;
    distributorRule10To24Id = r2.id;
    distributorRule500gId = r500.id;

    // Overlapping proposal rejected -> 409 BUSINESS_PRICING_CONFLICT
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/admin/business/pricing-rules')
        .set('Authorization', `Bearer ${reviewerStaffToken}`)
        .send({
          pricingTierId: distributorTierId,
          productVariantId: variant1KgId,
          minQuantity: 8,
          maxQuantity: 12,
          unitPricePaise: 48000,
          effectiveFrom: '2026-01-01T00:00:00.000Z',
          changeReason: 'Conflicting slab',
        }),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_PRICING_CONFLICT,
    );

    // Non-MAIN_ADMIN cannot approve or reject wholesale pricing -> 403 BUSINESS_MAIN_ADMIN_REQUIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/business/pricing-rules/${distributorRule1To9Id}/approve`)
        .set('Authorization', `Bearer ${reviewerStaffToken}`)
        .send({ reason: 'Unauthorized approval try' }),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_MAIN_ADMIN_REQUIRED,
    );

    // Assign tier to Business A (while rules are still PENDING -> checkout must NOT use unapproved rules!)
    await request(app.getHttpServer())
      .post(`/api/v1/admin/business/${businessAId}/pricing-assignment`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        pricingTierId: distributorTierId,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        assignmentReason: 'Assigned distributor tier',
      })
      .expect(200);

    // Unapproved rules must NOT yield wholesale pricing -> 409 BUSINESS_PRICING_NOT_AVAILABLE
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/business/products/${productId}/variants/${variant1KgId}/pricing`)
        .query({ quantity: 10 })
        .set('Authorization', `Bearer ${customerAToken}`),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_PRICING_NOT_AVAILABLE,
    );

    // MAIN_ADMIN approves r1, r2, r500 and rejects rReject
    await request(app.getHttpServer())
      .post(`/api/v1/admin/business/pricing-rules/${distributorRule1To9Id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved slab 1-9' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/business/pricing-rules/${distributorRule10To24Id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved slab 10-24' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/business/pricing-rules/${distributorRule500gId}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved 500G slab' })
      .expect(200);

    const rejRuleRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/business/pricing-rules/${rReject.id}/reject`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Margin below threshold' })
      .expect(200);
    expect(rejRuleRes.body.approvalStatus).toBe(ApprovalStatus.REJECTED);

    // Verify pricing history recorded proposals, approvals, and rejection
    const histRes = await request(app.getHttpServer())
      .get('/api/v1/admin/business/pricing-history')
      .query({ productVariantId: variant1KgId })
      .set('Authorization', `Bearer ${reviewerStaffToken}`)
      .expect(200);
    expect(histRes.body.length).toBeGreaterThanOrEqual(6);

    // 3. Configure commercial controls: variant MOQ=5 on 1KG, restricted category, minOrderValue=200000 paise, allowedPostalCodes=['422001']
    await request(app.getHttpServer())
      .put(`/api/v1/admin/business/variant-controls/${variant1KgId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ minOrderQuantity: 5, maxOrderQuantity: 100, isB2bOrderable: true })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/business/${businessAId}/controls`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        minOrderValuePaise: 200000,
        restrictedCategoryIds: [categoryRestrictedId],
        allowedPostalCodes: ['422001'],
      })
      .expect(200);

    // 4. Approved Business A reads wholesale catalogue & variant quantity breaks (restricted category excluded)
    const catRes = await request(app.getHttpServer())
      .get('/api/v1/business/catalogue')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    const items = catRes.body.items as Array<{
      productId: string;
      variants: Array<{ variantId: string; minOrderQuantity: number }>;
    }>;
    const myProd = items.find((x) => x.productId === productId);
    expect(myProd).toBeDefined();
    expect(items.some((x) => x.variants.some((v) => v.variantId === restrictedVariantId))).toBe(
      false,
    );
    expect(myProd!.variants.find((v) => v.variantId === variant1KgId)?.minOrderQuantity).toBe(5);

    const varPriceRes = await request(app.getHttpServer())
      .get(`/api/v1/business/products/${productId}/variants/${variant1KgId}/pricing`)
      .query({ quantity: 10 })
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(varPriceRes.body.unitPricePaise).toBe(47500);
    expect(varPriceRes.body.lineTotalPaise).toBe(475000);

    // 5. Reject unapproved Business B from wholesale pricing -> 403 BUSINESS_APPROVAL_REQUIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/business/catalogue')
        .set('Authorization', `Bearer ${customerBToken}`),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_APPROVAL_REQUIRED,
    );

    // 6. Enforce MOQ, restricted category, min order value, manipulated price, non-online payment, & insufficient stock
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/cart/items')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ productVariantId: variant1KgId, quantity: 3 }),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_QUANTITY_INVALID,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/cart/items')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ productVariantId: restrictedVariantId, quantity: 1 }),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
    );

    // Manipulated frontend unitPricePaise -> 409 BUSINESS_CHECKOUT_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/checkout')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          items: [{ productVariantId: variant1KgId, quantity: 10, unitPricePaise: 100 }],
          paymentMethod: PaymentMethod.UPI,
        }),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
    );

    // Disallowed non-online payment method (COD) -> 400 BUSINESS_REQUEST_INVALID
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/checkout')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          items: [{ productVariantId: variant1KgId, quantity: 10 }],
          paymentMethod: 'CASH_ON_DELIVERY',
        }),
      400,
      BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
    );

    // Below minOrderValuePaise (5 * 50000 = 250000 passes; test 500G * 2 = 52000 < 200000) -> 409 BUSINESS_MINIMUM_ORDER_NOT_MET
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/checkout')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          items: [{ productVariantId: variant500gId, quantity: 2 }],
          paymentMethod: PaymentMethod.NET_BANKING,
        }),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_MINIMUM_ORDER_NOT_MET,
    );

    // 7. Concurrent checkout on 500G (stock=12): qty=8 vs qty=8 -> 1 succeeds (201), 1 fails (409 BUSINESS_INSUFFICIENT_STOCK)
    const [cRes1, cRes2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/business/checkout')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          items: [{ productVariantId: variant500gId, quantity: 8 }],
          paymentMethod: PaymentMethod.UPI,
          idempotencyKey: `b2b-conc-1-${Date.now()}`,
        }),
      request(app.getHttpServer())
        .post('/api/v1/business/checkout')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          items: [{ productVariantId: variant500gId, quantity: 8 }],
          paymentMethod: PaymentMethod.UPI,
          idempotencyKey: `b2b-conc-2-${Date.now()}`,
        }),
    ]);
    expect([cRes1.status, cRes2.status].sort((a, b) => a - b)).toEqual([201, 409]);

    // 8. Cart + Idempotent Checkout for Variant 1KG (qty=10 -> 47500 * 10 = 475000 paise)
    await request(app.getHttpServer())
      .post('/api/v1/business/cart/items')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ productVariantId: variant1KgId, quantity: 10 })
      .expect(200);

    const idempKey = `b2b-main-ord-${Date.now()}`;
    const checkout1 = await request(app.getHttpServer())
      .post('/api/v1/business/checkout')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        fulfilmentType: FulfilmentType.HOME_DELIVERY,
        paymentMethod: PaymentMethod.DEBIT_CARD,
        idempotencyKey: idempKey,
      })
      .expect(201);
    confirmedB2bOrderId = checkout1.body.orderId;
    expect(checkout1.body.orderChannel).toBe(OrderChannel.B2B);
    expect(checkout1.body.orderStatus).toBe(OrderStatus.PENDING_PAYMENT);
    expect(checkout1.body.requiresAdvancePayment).toBe(true);
    expect(checkout1.body.totalPayablePaise).toBe(475000);

    // Duplicate idempotent checkout returns exact same order without duplicate reservation
    const checkoutDup = await request(app.getHttpServer())
      .post('/api/v1/business/checkout')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        fulfilmentType: FulfilmentType.HOME_DELIVERY,
        paymentMethod: PaymentMethod.DEBIT_CARD,
        idempotencyKey: idempKey,
      })
      .expect(201);
    expect(checkoutDup.body.orderId).toBe(confirmedB2bOrderId);
    expect(checkoutDup.body.created).toBe(false);
  }, 30000);

  it('integrates online payment, B2B GST invoice, fulfilment, historical price preservation, suspension, reorder, and Swagger', async () => {
    const paymentService = app.get(PaymentService);
    const mockGateway = app
      .get(PaymentGatewayRegistry)
      .getProvider(PaymentProvider.MOCK) as MockPaymentGatewayProvider;

    // 1. Complete advance online payment via Task 10 (failed attempt keeps order PENDING_PAYMENT; authoritative capture confirms)
    const payIdempKey = `pay-b2b-${Date.now()}`;
    const payInit = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', payIdempKey)
      .send({
        orderId: confirmedB2bOrderId,
        paymentMethod: PaymentMethod.UPI,
      })
      .expect(201);
    const paymentId = payInit.body.id as string;

    // First simulate payment failure -> order stays PENDING_PAYMENT
    mockGateway.setFixtureBehavior(payIdempKey, {
      outcome: 'FAILED',
      failureCode: 'MOCK_BANK_DECLINED',
      failureMessage: 'Payment declined at bank',
    });
    await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({})
      .expect(502);

    const unpaidOrderRes = await request(app.getHttpServer())
      .get(`/api/v1/business/orders/${confirmedB2bOrderId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(unpaidOrderRes.body.orderStatus).toBe(OrderStatus.PENDING_PAYMENT);

    // Now clear failure fixture, create CREATED attempt, and execute authoritative verification
    mockGateway.clearFixtureBehaviors();
    const attemptOkRes = await request(app.getHttpServer())
      .post(`/api/v1/payments/${paymentId}/attempts`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({})
      .expect(201);
    const attemptId = attemptOkRes.body.id as string;
    await prisma.paymentAttempt.update({
      where: { id: attemptId },
      data: { providerPaymentRef: `mock_txn_b2b_${Date.now()}` },
    });

    await paymentService.verifyAndApplyAttemptResult(paymentId, attemptId);

    // Order is now CONFIRMED
    const orderDetailRes = await request(app.getHttpServer())
      .get(`/api/v1/business/orders/${confirmedB2bOrderId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(orderDetailRes.body.orderStatus).toBe(OrderStatus.CONFIRMED);

    // Customer B accessing Business A order -> 404 BUSINESS_ORDER_NOT_FOUND
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/business/orders/${confirmedB2bOrderId}`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      BUSINESS_ERROR_CODES.BUSINESS_ORDER_NOT_FOUND,
    );

    // 2. Schedule fulfilment via Task 17 (delivery serviceability + slot) and move to DISPATCHED
    const servRule = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/serviceability')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        postalCode: '422001',
        deliveryZone: 'NASHIK_B2B',
        city: 'Nashik',
        state: 'Maharashtra',
        warehouseId,
        supportedFulfilmentTypes: [
          FulfilmentExecutionType.HOME_DELIVERY,
          FulfilmentExecutionType.STORE_PICKUP,
        ],
        distanceKm: 4,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      .expect(201);
    createdServiceRuleIds.push(servRule.body.id);

    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const slotRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/slots')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.STORE_PICKUP,
        warehouseId,
        deliveryZone: 'NASHIK_B2B',
        serviceAreaLabel: 'Nashik B2B Depot Pickup',
        slotDate: tomorrow,
        startTime: `${tomorrow}T06:00:00.000Z`,
        endTime: `${tomorrow}T08:00:00.000Z`,
        capacity: 10,
      })
      .expect(201);
    createdSlotId = slotRes.body.id;
    createdSlotIds.push(createdSlotId);

    const schedRes = await request(app.getHttpServer())
      .post(`/api/v1/orders/${confirmedB2bOrderId}/fulfilment`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.STORE_PICKUP,
        pickupWarehouseId: warehouseId,
        slotId: createdSlotId,
      })
      .expect(201);
    const fulfilmentId = schedRes.body.fulfilmentId as string;

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${fulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: 'PACKED', reason: 'Packed for B2B pickup' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${fulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: 'READY_FOR_PICKUP', reason: 'Ready at B2B counter' })
      .expect(200);

    // 3. Issue B2B GST Invoice via Task 13 (idempotent repeat does not duplicate)
    const invGenRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${confirmedB2bOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Issue B2B GST invoice' })
      .expect(201);
    const invId = invGenRes.body.invoiceId as string;

    const invRepeatRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/orders/${confirmedB2bOrderId}/invoice/generate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Duplicate check' })
      .expect(200);
    expect(invRepeatRes.body.invoiceId).toBe(invId);

    const invDetailRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/invoices/${invId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .expect(200);
    expect(invDetailRes.body.invoiceType).toBe(InvoiceType.B2B);
    expect(invDetailRes.body.buyerGstin).toBe(gstinA);
    expect(invDetailRes.body.buyerGstinVerified).toBe(true);
    expect(invDetailRes.body.grandTotalPaise).toBe(475000);

    // 4. Subsequent price increase (deactivate old 10-24 rule, approve higher price 49000) does NOT alter historical order!
    await prisma.businessVariantPriceTier.update({
      where: { id: distributorRule10To24Id },
      data: { isActive: false },
    });
    const newPriceRule = await request(app.getHttpServer())
      .post('/api/v1/admin/business/pricing-rules')
      .set('Authorization', `Bearer ${reviewerStaffToken}`)
      .send({
        pricingTierId: distributorTierId,
        productVariantId: variant1KgId,
        minQuantity: 10,
        maxQuantity: 24,
        unitPricePaise: 49000,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        changeReason: 'New wholesale rate 49000',
      })
      .expect(201);
    createdRuleIds.push(newPriceRule.body.id);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/business/pricing-rules/${newPriceRule.body.id}/approve`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Approved rate update' })
      .expect(200);

    const histOrderCheck = await request(app.getHttpServer())
      .get(`/api/v1/business/orders/${confirmedB2bOrderId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(histOrderCheck.body.totalPayablePaise).toBe(475000);
    expect(histOrderCheck.body.items[0].unitSellingPricePaise).toBe(47500);

    // 5. MAIN_ADMIN suspends Business A -> new purchases & reorder blocked, historical orders/invoices STILL accessible!
    await request(app.getHttpServer())
      .post(`/api/v1/admin/business/${businessAId}/suspend`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Compliance audit hold' })
      .expect(200);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/business/catalogue')
        .set('Authorization', `Bearer ${customerAToken}`),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_ACCOUNT_SUSPENDED,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/business/orders/${confirmedB2bOrderId}/reorder`)
        .set('Authorization', `Bearer ${customerAToken}`),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_ACCOUNT_SUSPENDED,
    );

    // Historical order & invoice remain accessible during suspension
    await request(app.getHttpServer())
      .get(`/api/v1/business/orders/${confirmedB2bOrderId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/orders/${confirmedB2bOrderId}/invoice`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    // 6. Reactivate Business A & Reorder -> recalculates NEW wholesale price (49000 * 10 = 490000) into cart!
    await request(app.getHttpServer())
      .post(`/api/v1/admin/business/${businessAId}/reactivate`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: 'Compliance cleared' })
      .expect(200);

    const reorderRes = await request(app.getHttpServer())
      .post(`/api/v1/business/orders/${confirmedB2bOrderId}/reorder`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(reorderRes.body.recalculatedItems[0].unitPricePaise).toBe(49000);
    expect(reorderRes.body.cart.subtotalPaise).toBe(490000);

    // 7. Verify Swagger OpenAPI documents all Task 18 B2B paths
    const docsRes = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);
    const paths = Object.keys(docsRes.body.paths ?? {});
    expect(paths).toContain('/api/v1/business/applications');
    expect(paths).toContain('/api/v1/business/profile');
    expect(paths).toContain('/api/v1/business/documents');
    expect(paths).toContain('/api/v1/business/catalogue');
    expect(paths).toContain('/api/v1/business/products/{productId}/variants/{variantId}/pricing');
    expect(paths).toContain('/api/v1/business/orders');
    expect(paths).toContain('/api/v1/business/orders/{orderId}');
    expect(paths).toContain('/api/v1/business/orders/{orderId}/reorder');
    expect(paths).toContain('/api/v1/admin/business/applications');
    expect(paths).toContain('/api/v1/admin/business/applications/{applicationId}/review');
    expect(paths).toContain('/api/v1/admin/business/{businessId}/suspend');
    expect(paths).toContain('/api/v1/admin/business/pricing-tiers');
    expect(paths).toContain('/api/v1/admin/business/pricing-rules');
    expect(paths).toContain('/api/v1/admin/business/pricing-rules/{ruleId}/approve');
    expect(paths).toContain('/api/v1/admin/business/pricing-rules/{ruleId}/reject');
    expect(paths).toContain('/api/v1/admin/business/{businessId}/pricing-assignment');
    expect(paths).toContain('/api/v1/admin/business/pricing-history');
    expect(paths).toContain('/api/v1/business/application');
    expect(paths).toContain('/api/v1/business/memberships');
    expect(paths).toContain('/api/v1/business/catalogue/categories');
    expect(paths).toContain('/api/v1/business/products/{productId}');
    expect(paths).toContain('/api/v1/business/pricing/quote');
    expect(paths).toContain('/api/v1/business/checkout/validate');
    expect(paths).toContain('/api/v1/business/orders/{orderId}/invoice');
    expect(paths).toContain('/api/v1/business/orders/{orderId}/refunds');
    expect(paths).toContain('/api/v1/business/orders/{orderId}/credit-notes');
  }, 30000);

  it('supports memberships, quote & checkout validation, pricing updates, document permission checks, and order financial subroutes', async () => {
    // 1. Application + document single lookup + staff permission error contract
    const appRes = await request(app.getHttpServer())
      .get('/api/v1/business/application')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(appRes.body.applicationId).toBe(businessAId);
    expect(Array.isArray(appRes.body.requiredDocumentTypes)).toBe(true);

    const docRes = await request(app.getHttpServer())
      .get(`/api/v1/business/documents/${docGstId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(docRes.body.id).toBe(docGstId);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/business/documents/${docGstId}/review`)
        .set('Authorization', `Bearer ${plainStaffToken}`)
        .send({ decision: 'APPROVED', reason: 'No doc permission' }),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_DOCUMENT_PERMISSION_DENIED,
    );

    // 2. Memberships: invite read-only buyer member, verify catalogue allowed, orders.manage denied, then revoke
    const memberSuffix = Date.now().toString().slice(-6);
    const memberUser = await prisma.user.create({
      data: {
        mobileNumber: `+918699${memberSuffix}`.slice(0, 14),
        email: `b2b-member-${memberSuffix}@kisan.test`,
        userType: UserType.CUSTOMER,
        accountStatus: AccountStatus.ACTIVE,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] B2B Member Buyer',
            preferredLanguage: PreferredLanguage.ENGLISH,
          },
        },
      },
    });
    createdUserIds.push(memberUser.id);
    const memberToken = signActorTokenForTesting(
      {
        kind: 'CUSTOMER',
        sub: memberUser.id,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      TEST_TOKEN_SECRET,
    );

    const addMemberRes = await request(app.getHttpServer())
      .post('/api/v1/business/memberships')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        userId: memberUser.id,
        membershipRole: 'BUYER',
        grantedPermissions: ['catalogue.read'],
      })
      .expect(201);
    expect(addMemberRes.body.userId).toBe(memberUser.id);

    const listMembersRes = await request(app.getHttpServer())
      .get('/api/v1/business/memberships')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(listMembersRes.body.length).toBeGreaterThanOrEqual(2);

    // Member can read B2B catalogue categories & product details
    const catRes = await request(app.getHttpServer())
      .get('/api/v1/business/catalogue/categories')
      .set('Authorization', `Bearer ${memberToken}`)
      .expect(200);
    expect(
      catRes.body.categories.some(
        (c: { categoryId: string }) => c.categoryId === categoryAllowedId,
      ),
    ).toBe(true);

    // Member lacking 'orders.manage' gets 403 on cart add
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/cart/items')
        .set('Authorization', `Bearer ${memberToken}`)
        .send({ productVariantId: variant1KgId, quantity: 10 }),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_PERMISSION_DENIED,
    );

    // Revoke membership -> member loses B2B purchasing access -> 403 BUSINESS_APPROVAL_REQUIRED
    await request(app.getHttpServer())
      .delete(`/api/v1/business/memberships/${addMemberRes.body.id}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get('/api/v1/business/catalogue/categories')
        .set('Authorization', `Bearer ${memberToken}`),
      403,
      BUSINESS_ERROR_CODES.BUSINESS_APPROVAL_REQUIRED,
    );

    // 3. Product detail, multi-line quote, cart item by cartItemId, checkout validate & quote drift checks
    const prodRes = await request(app.getHttpServer())
      .get(`/api/v1/business/products/${productId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(prodRes.body.productId).toBe(productId);
    expect(prodRes.body.variants.length).toBe(2);

    const quoteRes = await request(app.getHttpServer())
      .post('/api/v1/business/pricing/quote')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ items: [{ variantId: variant1KgId, quantity: 10 }] })
      .expect(200);
    expect(quoteRes.body.subtotalPaise).toBe(490000);
    expect(typeof quoteRes.body.quoteExpiresAt).toBe('string');

    // Preflight validate succeeds with matching quote
    const validateRes = await request(app.getHttpServer())
      .post('/api/v1/business/checkout/validate')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        items: [{ productVariantId: variant1KgId, quantity: 10 }],
        quotedSubtotalPaise: 490000,
        quoteExpiresAt: quoteRes.body.quoteExpiresAt,
      })
      .expect(200);
    expect(validateRes.body.valid).toBe(true);

    // Expired quote -> 409 BUSINESS_PRICING_EXPIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/checkout/validate')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          items: [{ productVariantId: variant1KgId, quantity: 10 }],
          quoteExpiresAt: '2020-01-01T00:00:00.000Z',
        }),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_PRICING_EXPIRED,
    );

    // Price drift -> 409 BUSINESS_PRICE_CHANGED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/business/checkout/validate')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          items: [{ productVariantId: variant1KgId, quantity: 10 }],
          quotedSubtotalPaise: 475000,
          quoteExpiresAt: quoteRes.body.quoteExpiresAt,
        }),
      409,
      BUSINESS_ERROR_CODES.BUSINESS_PRICE_CHANGED,
    );

    // Cart item update/delete using cartItemId
    const cartAddRes = await request(app.getHttpServer())
      .post('/api/v1/business/cart/items')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ productVariantId: variant1KgId, quantity: 10 })
      .expect(200);
    const addedItem = cartAddRes.body.items.find(
      (i: { productVariantId: string }) => i.productVariantId === variant1KgId,
    );
    expect(addedItem?.cartItemId).toBeDefined();

    const patchById = await request(app.getHttpServer())
      .patch(`/api/v1/business/cart/items/${addedItem.cartItemId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ quantity: 12 })
      .expect(200);
    const updatedItem = patchById.body.items.find(
      (i: { cartItemId: string }) => i.cartItemId === addedItem.cartItemId,
    );
    expect(updatedItem.quantity).toBe(12);

    await request(app.getHttpServer())
      .delete(`/api/v1/business/cart/items/${addedItem.cartItemId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    // 4. Admin PATCH pricing-tier & pricing-rule endpoints
    const tierPatch = await request(app.getHttpServer())
      .patch(`/api/v1/admin/business/pricing-tiers/${distributorTierId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ description: 'Updated distributor pricing tier' })
      .expect(200);
    expect(tierPatch.body.description).toBe('Updated distributor pricing tier');

    const pendingRule = await request(app.getHttpServer())
      .post('/api/v1/admin/business/pricing-rules')
      .set('Authorization', `Bearer ${reviewerStaffToken}`)
      .send({
        pricingTierId: distributorTierId,
        productVariantId: variant1KgId,
        minQuantity: 25,
        maxQuantity: 49,
        unitPricePaise: 46000,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        changeReason: 'Bulk 25-49 slab proposal',
      })
      .expect(201);
    createdRuleIds.push(pendingRule.body.id);

    const patchedPending = await request(app.getHttpServer())
      .patch(`/api/v1/admin/business/pricing-rules/${pendingRule.body.id}`)
      .set('Authorization', `Bearer ${reviewerStaffToken}`)
      .send({ unitPricePaise: 45500, changeReason: 'Revised 25-49 slab prior to approval' })
      .expect(200);
    expect(patchedPending.body.unitPricePaise).toBe(45500);

    // 5. Business order financial subroutes (invoice, pdf download, refunds, credit-notes) & notification
    const orderInvRes = await request(app.getHttpServer())
      .get(`/api/v1/business/orders/${confirmedB2bOrderId}/invoice`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(orderInvRes.body.orderId).toBe(confirmedB2bOrderId);

    const orderPdfRes = await request(app.getHttpServer())
      .get(`/api/v1/business/orders/${confirmedB2bOrderId}/invoice/download`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(orderPdfRes.headers['content-type']).toContain('application/pdf');

    const refundsRes = await request(app.getHttpServer())
      .get(`/api/v1/business/orders/${confirmedB2bOrderId}/refunds`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(refundsRes.body.orderId).toBe(confirmedB2bOrderId);
    expect(Array.isArray(refundsRes.body.refunds)).toBe(true);

    const cnRes = await request(app.getHttpServer())
      .get(`/api/v1/business/orders/${confirmedB2bOrderId}/credit-notes`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(cnRes.body.orderId).toBe(confirmedB2bOrderId);
    expect(Array.isArray(cnRes.body.creditNotes)).toBe(true);

    const orderCreatedNotif = await prisma.notification.findFirst({
      where: {
        customer: { businessProfile: { id: businessAId } },
        title: { contains: 'Order' },
      },
      orderBy: { createdAt: 'desc' },
    });
    expect(orderCreatedNotif).not.toBeNull();
  }, 30000);
});
