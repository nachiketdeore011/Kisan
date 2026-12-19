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
  BatchInspectionStatus,
  DeliveryAgentType,
  DeliveryFailureReason,
  DeliveryVerificationMethod,
  DeliveryVerificationStatus,
  FulfilmentExecutionType,
  FulfilmentLifecycleStatus,
  GuestOtpVerificationStatus,
  InventoryBatchStatus,
  OrderStatus,
  OrderType,
  PackageUnit,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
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
import { FULFILMENT_ERROR_CODES } from '../src/modules/fulfilment/fulfilment-errors';
import { FulfilmentNotificationService } from '../src/modules/fulfilment/fulfilment-notification.service';

const TEST_TOKEN_SECRET = 'kisan-test-actor-signing-secret-123456';

describe('Task 17 Delivery, Pickup & Order Fulfilment Management System (Phases 1-8 e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let notificationService: FulfilmentNotificationService;

  const createdUserIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdWarehouseIds: string[] = [];
  const createdRuleIds: string[] = [];
  const createdPricingRuleIds: string[] = [];
  const createdSlotIds: string[] = [];
  const createdAgentIds: string[] = [];
  const createdVariantIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdCategoryIds: string[] = [];
  const createdSupplierIds: string[] = [];
  const createdReceiptIds: string[] = [];
  const createdReceiptItemIds: string[] = [];
  const createdBatchIds: string[] = [];

  let mainAdminToken = '';
  let opsManagerToken = '';
  let deliveryAgentAToken = '';
  let deliveryAgentBToken = '';
  let warehouseStaffToken = '';
  let customerAToken = '';
  let customerBToken = '';
  let guestToken = '';

  let mainAdminUserId = '';
  let agentAUserId = '';
  let customerAId = '';
  let customerBId = '';
  let customerAAddressId = '';

  let warehouseId = '';
  let variantKgId = '';
  let pricingRuleId = '';
  let serviceRuleCentralId = '';
  let slotDeliveryCap1Id = '';
  let slotDeliveryOpenId = '';
  let slotDeliveryFullId = '';
  let slotPickupId = '';
  let slotSundayId = '';

  let agentAId = '';
  let inactiveAgentId = '';

  let orderPaidHomeId = '';
  let orderPaidConcurrentBId = '';
  let orderUnpaidId = '';
  let orderMissingWeightId = '';
  let orderQuarantinedStockId = '';
  let guestPickupOrderId = '';
  let sundayOrderPreCutoffId = '';
  let sundayOrderPostCutoffId = '';

  function expectErrorEnvelope(res: request.Response, statusCode: number, code: string): void {
    expect(res.status).toBe(statusCode);
    expect(res.body).toMatchObject({ statusCode, code });
    expect(typeof res.body.message).toBe('string');
    expect(Array.isArray(res.body.details)).toBe(true);
    expect(typeof res.body.requestId).toBe('string');
    expect(typeof res.body.timestamp).toBe('string');
  }

  function nextSundayUtcDateString(minDaysAhead = 2): string {
    const d = new Date(Date.now() + minDaysAhead * 86_400_000);
    while (d.getUTCDay() !== 0) {
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return d.toISOString().slice(0, 10);
  }

  function pastOrCurrentSundayUtcDateString(): string {
    // Pick the nearest Sunday within <1 day ahead or most recent Sunday so Friday 18:00 IST cutoff has passed
    const d = new Date();
    const day = d.getUTCDay();
    if (day === 6) {
      // Saturday -> tomorrow Sunday: Friday 18:00 IST already passed!
      d.setUTCDate(d.getUTCDate() + 1);
      return d.toISOString().slice(0, 10);
    }
    // Otherwise pick most recent past Sunday (cutoff guaranteed in the past)
    d.setUTCDate(d.getUTCDate() - day);
    return d.toISOString().slice(0, 10);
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
    notificationService = moduleRef.get(FulfilmentNotificationService);

    await prisma.fulfilmentConfiguration.updateMany({
      where: { isActive: true },
      data: {
        sundayPreorderEnabled: false,
        preorderCutoffWeekday: null,
        preorderCutoffTime: null,
      },
    });

    const suffix = Date.now().toString().slice(-6);
    const exp = Math.floor(Date.now() / 1000) + 3600;

    // 1. Seed Task 17 Permissions & Roles
    const ensurePerm = (identifier: string, action: string, isAdminOnly = false) =>
      prisma.permission.upsert({
        where: { identifier },
        update: {},
        create: {
          identifier,
          description: `Permission ${identifier}`,
          resource: 'fulfilment',
          action,
          isFinancial: false,
          isAdminOnly,
        },
      });

    const pRead = await ensurePerm('fulfilment.read', 'read');
    const pManage = await ensurePerm('fulfilment.manage', 'manage');
    const pAssign = await ensurePerm('fulfilment.assign', 'assign');
    const pVerify = await ensurePerm('fulfilment.verify', 'verify');
    const pConfig = await ensurePerm('fulfilment.configuration.manage', 'configuration.manage');
    const pPricing = await ensurePerm('fulfilment.pricing.manage', 'pricing.manage', true);
    const pAgents = await ensurePerm('fulfilment.agents.manage', 'agents.manage');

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
    const warehouseRole = await prisma.role.upsert({
      where: { code: RoleCode.WAREHOUSE_STAFF },
      update: {},
      create: { code: RoleCode.WAREHOUSE_STAFF, name: 'Warehouse Staff' },
    });

    const grant = (roleId: string, permissionId: string) =>
      prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId } },
        update: {},
        create: { roleId, permissionId },
      });

    for (const p of [pRead, pManage, pAssign, pVerify, pConfig, pPricing, pAgents]) {
      await grant(mainAdminRole.id, p.id);
    }
    for (const p of [pRead, pManage, pAssign, pConfig, pPricing, pAgents]) {
      await grant(opsRole.id, p.id);
    }
    for (const p of [pRead, pManage, pVerify]) {
      await grant(warehouseRole.id, p.id);
    }

    const makeStaff = async (tag: string, roleId: string) => {
      const u = await prisma.user.create({
        data: {
          mobileNumber: `+91871${tag}${suffix}`.slice(0, 14),
          email: `fulfil-staff-${tag}-${suffix}@kisan.test`,
          userType: UserType.STAFF,
          accountStatus: AccountStatus.ACTIVE,
          staffProfile: {
            create: {
              fullName: `[DEV-TEST] Fulfil Staff ${tag}`,
              employeeRef: `EMP-FUL-${tag}-${suffix}`,
              department: 'FULFILMENT',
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

    const admin = await makeStaff('01', mainAdminRole.id);
    mainAdminUserId = admin.userId;
    mainAdminToken = admin.token;

    opsManagerToken = (await makeStaff('02', opsRole.id)).token;

    const agentA = await makeStaff('03', warehouseRole.id);
    agentAUserId = agentA.userId;
    deliveryAgentAToken = agentA.token;

    const agentB = await makeStaff('04', warehouseRole.id);
    deliveryAgentBToken = agentB.token;

    warehouseStaffToken = (await makeStaff('05', warehouseRole.id)).token;

    // 2. Customers & Verified Guest
    const custA = await prisma.user.create({
      data: {
        mobileNumber: `+918720${suffix}`,
        email: `fulfil-custa-${suffix}@kisan.test`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Fulfil Cust A',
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
        mobileNumber: `+918730${suffix}`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: { fullName: '[DEV-TEST] Fulfil Cust B' },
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

    const addrA = await prisma.customerAddress.create({
      data: {
        customerId: customerAId,
        addressName: 'Home Nashik',
        recipientName: 'Aarav Deshmukh',
        recipientPhone: '+918720' + suffix,
        addressLine1: '12 College Road',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422001',
      },
    });
    customerAAddressId = addrA.id;

    // 3. Warehouse, Category, Products, Variants, Supplier, GRN & Inventory Batches (FEFO + Quarantined)
    const warehouse = await prisma.warehouse.create({
      data: {
        name: `[DEV-TEST] Nashik Hub ${suffix}`,
        warehouseCode: `WH-NSK-${suffix}`,
        address: 'Plot 7, Satpur MIDC',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422001',
        contactNumber: '+912532200111',
        status: WarehouseStatus.ACTIVE,
      },
    });
    warehouseId = warehouse.id;
    createdWarehouseIds.push(warehouse.id);

    const cat = await prisma.category.create({
      data: {
        name: `[DEV-TEST] Fulfil Cat ${suffix}`,
        slug: `fulfil-cat-${suffix}`,
        isActive: true,
      },
    });
    createdCategoryIds.push(cat.id);

    const prod = await prisma.product.create({
      data: {
        categoryId: cat.id,
        name: `[DEV-TEST] Organic A2 Ghee ${suffix}`,
        slug: `organic-ghee-${suffix}`,
        shortDescription: 'Organic A2 bilona cow ghee',
        description: 'Pure A2 cultured cow ghee in glass jar',
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        createdByUserId: mainAdminUserId,
      },
    });
    createdProductIds.push(prod.id);

    const variantKg = await prisma.productVariant.create({
      data: {
        productId: prod.id,
        sku: `FUL-GHEE-1KG-${suffix}`,
        variantName: '1 Kg Glass Jar',
        packageQuantity: 1,
        packageUnit: PackageUnit.KG,
        sellingPricePaise: 120000,
      },
    });
    variantKgId = variantKg.id;
    const variantNoWeight = await prisma.productVariant.create({
      data: {
        productId: prod.id,
        sku: `FUL-OIL-1L-NOWT-${suffix}`,
        variantName: '1 L Bottle (no weightGrams)',
        packageQuantity: 1,
        packageUnit: PackageUnit.L,
        sellingPricePaise: 45000,
      },
    });
    const variantQuarantined = await prisma.productVariant.create({
      data: {
        productId: prod.id,
        sku: `FUL-SALT-QUAR-${suffix}`,
        variantName: '500g Quarantined Only',
        packageQuantity: 500,
        packageUnit: PackageUnit.G,
        sellingPricePaise: 12000,
      },
    });
    createdVariantIds.push(variantKg.id, variantNoWeight.id, variantQuarantined.id);

    const supplier = await prisma.supplier.create({
      data: {
        businessName: `[DEV-TEST] Nashik Producer ${suffix}`,
        supplierCode: `SUP-FUL-${suffix}`,
        contactPerson: 'Suresh Patil',
        phoneNumber: '+919822001100',
        businessAddress: 'MIDC Satpur, Nashik',
        pinCode: '422001',
        supplierType: SupplierType.FARMER_OR_PRODUCER,
        status: SupplierStatus.ACTIVE,
      },
    });
    createdSupplierIds.push(supplier.id);

    const staffRow = await prisma.staffProfile.findUniqueOrThrow({
      where: { userId: mainAdminUserId },
    });
    const receipt = await prisma.purchaseReceipt.create({
      data: {
        grnNumber: `GRN-FUL-${suffix}`,
        supplierId: supplier.id,
        warehouseId: warehouse.id,
        actualReceivedDate: new Date(),
        receivedByStaffId: staffRow.id,
        receiptStatus: PurchaseReceiptStatus.COMPLETED,
      },
    });
    createdReceiptIds.push(receipt.id);

    const rItemKg = await prisma.purchaseReceiptItem.create({
      data: {
        receiptId: receipt.id,
        productVariantId: variantKg.id,
        quantityExpected: 100,
        quantityReceived: 100,
        quantityAccepted: 100,
        unitPurchaseCostPaise: 70000,
      },
    });
    const rItemQuar = await prisma.purchaseReceiptItem.create({
      data: {
        receiptId: receipt.id,
        productVariantId: variantQuarantined.id,
        quantityExpected: 20,
        quantityReceived: 20,
        quantityAccepted: 0,
        unitPurchaseCostPaise: 5000,
      },
    });
    createdReceiptItemIds.push(rItemKg.id, rItemQuar.id);

    // Released FEFO batch for variantKg
    const releasedBatch = await prisma.inventoryBatch.create({
      data: {
        batchNumber: `B-FUL-REL-${suffix}`,
        productVariantId: variantKg.id,
        supplierId: supplier.id,
        purchaseReceiptItemId: rItemKg.id,
        warehouseId: warehouse.id,
        receivedDate: new Date(Date.now() - 86_400_000),
        expiryDate: new Date(Date.now() + 90 * 86_400_000),
        receivedQuantity: 100,
        acceptedQuantity: 100,
        currentBatchQuantity: 100,
        batchStatus: InventoryBatchStatus.RELEASED,
        inspectionStatus: BatchInspectionStatus.PASSED,
      },
    });
    await prisma.inventoryBalance.create({
      data: {
        productVariantId: variantKg.id,
        warehouseId: warehouse.id,
        inventoryBatchId: releasedBatch.id,
        onHandQuantity: 100,
        reservedQuantity: 0,
      },
    });

    // Quarantined-only batch for variantQuarantined (MUST NEVER BE ALLOCATED!)
    const quarBatch = await prisma.inventoryBatch.create({
      data: {
        batchNumber: `B-FUL-QUAR-${suffix}`,
        productVariantId: variantQuarantined.id,
        supplierId: supplier.id,
        purchaseReceiptItemId: rItemQuar.id,
        warehouseId: warehouse.id,
        receivedDate: new Date(),
        receivedQuantity: 20,
        acceptedQuantity: 0,
        currentBatchQuantity: 0,
        batchStatus: InventoryBatchStatus.QUARANTINED,
        inspectionStatus: BatchInspectionStatus.PENDING,
      },
    });
    await prisma.inventoryBalance.create({
      data: {
        productVariantId: variantQuarantined.id,
        warehouseId: warehouse.id,
        inventoryBatchId: quarBatch.id,
        onHandQuantity: 20,
        reservedQuantity: 0,
      },
    });
    createdBatchIds.push(releasedBatch.id, quarBatch.id);

    // 4. Orders & Payments
    const createTestOrder = async (opts: {
      tag: string;
      customerId: string | null;
      orderType: OrderType;
      paid: boolean;
      variant: { id: string; sku: string; variantName: string; price: number };
      quantity: number;
      targetSundayDate?: Date;
      cutoffAt?: Date;
      guest?: { mobile: string; ref: string };
    }) => {
      const subtotal = opts.variant.price * opts.quantity;
      const ord = await prisma.customerOrder.create({
        data: {
          orderNumber: `KISAN-FUL-${opts.tag}-${suffix}`,
          customerId: opts.customerId,
          orderType: opts.orderType,
          orderStatus: opts.paid ? OrderStatus.CONFIRMED : OrderStatus.PENDING_PAYMENT,
          currency: 'INR',
          productSubtotalPaise: subtotal,
          totalPayablePaise: subtotal,
          ...(opts.targetSundayDate
            ? {
                targetSundayDate: opts.targetSundayDate,
                preorderCutoffAt: opts.cutoffAt!,
                preorderCreatedAt: new Date(),
              }
            : {}),
          ...(opts.guest
            ? {
                guestName: 'Guest Fulfil Buyer',
                guestMobileNumber: opts.guest.mobile,
                guestOtpVerificationStatus: GuestOtpVerificationStatus.VERIFIED,
                guestOtpVerifiedAt: new Date(),
                guestOtpVerificationRef: opts.guest.ref,
              }
            : {}),
          items: {
            create: {
              productVariantId: opts.variant.id,
              skuSnapshot: opts.variant.sku,
              productNameSnapshot: prod.name,
              variantNameSnapshot: opts.variant.variantName,
              packageSizeSnapshot: '1 unit',
              unitSellingPricePaise: opts.variant.price,
              quantity: opts.quantity,
              lineSubtotalPaise: subtotal,
              finalLineTotalPaise: subtotal,
              productSnapshot: { sku: opts.variant.sku },
            },
          },
          addressSnapshot: {
            create: {
              recipientName: 'Aarav Deshmukh',
              mobileNumber: `+918720${suffix}`,
              addressLine1: '12 College Road',
              city: 'Nashik',
              state: 'Maharashtra',
              pinCode: '422001',
            },
          },
          ...(opts.paid
            ? {
                payments: {
                  create: {
                    paymentReference: `PAY-FUL-${opts.tag}-${suffix}`,
                    customerId: opts.customerId,
                    provider: PaymentProvider.MOCK,
                    paymentMethod: PaymentMethod.UPI,
                    status: PaymentStatus.CAPTURED,
                    expectedAmountPaise: subtotal,
                    capturedAmountPaise: subtotal,
                    completedAt: new Date(),
                  },
                },
              }
            : {}),
        },
      });
      createdOrderIds.push(ord.id);
      return ord;
    };

    const kgVarInfo = {
      id: variantKg.id,
      sku: variantKg.sku,
      variantName: variantKg.variantName,
      price: variantKg.sellingPricePaise,
    };

    orderPaidHomeId = (
      await createTestOrder({
        tag: 'HOME1',
        customerId: customerAId,
        orderType: OrderType.DAILY,
        paid: true,
        variant: kgVarInfo,
        quantity: 2,
      })
    ).id;

    orderPaidConcurrentBId = (
      await createTestOrder({
        tag: 'CONC',
        customerId: customerBId,
        orderType: OrderType.DAILY,
        paid: true,
        variant: kgVarInfo,
        quantity: 1,
      })
    ).id;

    orderUnpaidId = (
      await createTestOrder({
        tag: 'UNPAID',
        customerId: customerAId,
        orderType: OrderType.DAILY,
        paid: false,
        variant: kgVarInfo,
        quantity: 1,
      })
    ).id;

    orderMissingWeightId = (
      await createTestOrder({
        tag: 'NOWT',
        customerId: customerAId,
        orderType: OrderType.DAILY,
        paid: true,
        variant: {
          id: variantNoWeight.id,
          sku: variantNoWeight.sku,
          variantName: variantNoWeight.variantName,
          price: variantNoWeight.sellingPricePaise,
        },
        quantity: 1,
      })
    ).id;

    orderQuarantinedStockId = (
      await createTestOrder({
        tag: 'QUAR',
        customerId: customerAId,
        orderType: OrderType.DAILY,
        paid: true,
        variant: {
          id: variantQuarantined.id,
          sku: variantQuarantined.sku,
          variantName: variantQuarantined.variantName,
          price: variantQuarantined.sellingPricePaise,
        },
        quantity: 1,
      })
    ).id;

    const guestMobile = `+918799${suffix}`;
    const guestRef = `otp-ful-${suffix}`;
    guestPickupOrderId = (
      await createTestOrder({
        tag: 'GUEST',
        customerId: null,
        orderType: OrderType.DAILY,
        paid: true,
        variant: kgVarInfo,
        quantity: 1,
        guest: { mobile: guestMobile, ref: guestRef },
      })
    ).id;
    guestToken = signActorTokenForTesting(
      {
        kind: 'GUEST',
        sub: guestMobile,
        orderId: guestPickupOrderId,
        otpVerificationRef: guestRef,
        exp,
      },
      TEST_TOKEN_SECRET,
    );

    const futureSun = new Date(`${nextSundayUtcDateString(3)}T00:00:00.000Z`);
    sundayOrderPreCutoffId = (
      await createTestOrder({
        tag: 'SUNPRE',
        customerId: customerAId,
        orderType: OrderType.SUNDAY_PREORDER,
        paid: true,
        variant: kgVarInfo,
        quantity: 1,
        targetSundayDate: futureSun,
        cutoffAt: new Date(Date.now() + 86_400_000),
      })
    ).id;

    const pastSun = new Date(`${pastOrCurrentSundayUtcDateString()}T00:00:00.000Z`);
    sundayOrderPostCutoffId = (
      await createTestOrder({
        tag: 'SUNPOST',
        customerId: customerAId,
        orderType: OrderType.SUNDAY_PREORDER,
        paid: true,
        variant: kgVarInfo,
        quantity: 1,
        targetSundayDate: pastSun,
        cutoffAt: new Date(Date.now() - 86_400_000),
      })
    ).id;
  }, 45000);

  afterAll(async () => {
    if (createdRuleIds.length > 0) {
      await prisma.serviceabilityRule.updateMany({
        where: { id: { in: createdRuleIds } },
        data: { isActive: false },
      });
    }
    if (createdPricingRuleIds.length > 0) {
      await prisma.deliveryPricingRule.updateMany({
        where: { id: { in: createdPricingRuleIds } },
        data: { isActive: false },
      });
    }
    if (createdSlotIds.length > 0) {
      await prisma.deliverySlot.updateMany({
        where: { id: { in: createdSlotIds } },
        data: { isActive: false },
      });
    }
    if (createdAgentIds.length > 0) {
      await prisma.deliveryAgent.updateMany({
        where: { id: { in: createdAgentIds } },
        data: { isActive: false, isAvailable: false },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.userRole.deleteMany({ where: { userId: { in: createdUserIds } } });
    }

    await prisma.fulfilmentConfiguration.updateMany({
      where: { isActive: true },
      data: {
        sundayPreorderEnabled: false,
        preorderCutoffWeekday: null,
        preorderCutoffTime: null,
      },
    });

    await app?.close();
  });

  it('configures serviceability, pricing, slots, and agents with strict MAIN_ADMIN & RBAC enforcement', async () => {
    // 1. Missing auth -> 401
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/fulfilment/serviceability')
        .send({ postalCode: '422001', fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY }),
      401,
      AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
    );

    // 2. Non-MAIN_ADMIN attempting sensitive pricing rule creation -> 403 FULFILMENT_MAIN_ADMIN_REQUIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/admin/fulfilment/pricing-rules')
        .set('Authorization', `Bearer ${opsManagerToken}`)
        .send({
          ruleName: 'Unauthorized Pricing',
          deliveryZone: 'NASHIK_CENTRAL',
          baseChargePaise: 3000,
          baseDistanceKm: 5,
          additionalDistanceKmStep: 2,
          additionalDistanceChargePaise: 1000,
          baseWeightGrams: 2000,
          additionalWeightGramsStep: 1000,
          additionalWeightChargePaise: 1500,
          minChargePaise: 2500,
          maxChargePaise: 15000,
          effectiveFrom: '2026-01-01T00:00:00.000Z',
        }),
      403,
      FULFILMENT_ERROR_CODES.FULFILMENT_MAIN_ADMIN_REQUIRED,
    );

    // 3. MAIN_ADMIN creates pricing rule
    const priceRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/pricing-rules')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        ruleName: 'Nashik Central Rate',
        deliveryZone: 'NASHIK_CENTRAL',
        baseChargePaise: 3000,
        baseDistanceKm: 5,
        additionalDistanceKmStep: 2,
        additionalDistanceChargePaise: 1000,
        baseWeightGrams: 2000,
        additionalWeightGramsStep: 1000,
        additionalWeightChargePaise: 1500,
        minChargePaise: 2500,
        maxChargePaise: 15000,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      .expect(201);
    pricingRuleId = priceRes.body.id;
    createdPricingRuleIds.push(pricingRuleId);

    // 4. Configure Nashik serviceability rule (with blackout date 2026-12-25)
    const servRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/serviceability')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        postalCode: '422001',
        deliveryZone: 'NASHIK_CENTRAL',
        city: 'Nashik',
        state: 'Maharashtra',
        warehouseId,
        supportedFulfilmentTypes: [
          FulfilmentExecutionType.HOME_DELIVERY,
          FulfilmentExecutionType.STORE_PICKUP,
        ],
        distanceKm: 6.5,
        pricingRuleId,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
        blackoutDates: ['2026-12-25'],
      })
      .expect(201);
    serviceRuleCentralId = servRes.body.id;
    createdRuleIds.push(serviceRuleCentralId);

    // Check serviceable vs unserviceable vs blackout date
    const okServ = await request(app.getHttpServer())
      .post('/api/v1/fulfilment/serviceability')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ postalCode: '422001', fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY })
      .expect(200);
    expect(okServ.body.serviceable).toBe(true);
    expect(okServ.body.deliveryZone).toBe('NASHIK_CENTRAL');

    const blackedOutServ = await request(app.getHttpServer())
      .post('/api/v1/fulfilment/serviceability')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        postalCode: '422001',
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        date: '2026-12-25',
      })
      .expect(200);
    expect(blackedOutServ.body.serviceable).toBe(false);

    const unserv = await request(app.getHttpServer())
      .post('/api/v1/fulfilment/serviceability')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ postalCode: '999999', fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY })
      .expect(200);
    expect(unserv.body.serviceable).toBe(false);

    // 5. Create slots (capacity=1 concurrency slot, open slot, full-later slot, store pickup slot, sunday slot)
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const makeSlot = async (opts: {
      type: FulfilmentExecutionType;
      date: string;
      cap: number;
      sunday?: boolean;
      label: string;
      hourStart: string;
      hourEnd: string;
    }) => {
      const s = await request(app.getHttpServer())
        .post('/api/v1/admin/fulfilment/slots')
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({
          fulfilmentType: opts.type,
          warehouseId,
          deliveryZone: 'NASHIK_CENTRAL',
          serviceAreaLabel: opts.label,
          slotDate: opts.date,
          startTime: `${opts.date}T${opts.hourStart}:00.000Z`,
          endTime: `${opts.date}T${opts.hourEnd}:00.000Z`,
          capacity: opts.cap,
          isSundayPreorderSlot: Boolean(opts.sunday),
        })
        .expect(201);
      createdSlotIds.push(s.body.id);
      return s.body.id as string;
    };

    slotDeliveryCap1Id = await makeSlot({
      type: FulfilmentExecutionType.HOME_DELIVERY,
      date: tomorrow,
      cap: 1,
      label: 'Nashik Morning Cap 1',
      hourStart: '04:00',
      hourEnd: '06:00',
    });
    slotDeliveryOpenId = await makeSlot({
      type: FulfilmentExecutionType.HOME_DELIVERY,
      date: tomorrow,
      cap: 5,
      label: 'Nashik Afternoon Open',
      hourStart: '08:00',
      hourEnd: '10:00',
    });
    slotDeliveryFullId = await makeSlot({
      type: FulfilmentExecutionType.HOME_DELIVERY,
      date: tomorrow,
      cap: 1,
      label: 'Nashik Full Slot',
      hourStart: '11:00',
      hourEnd: '13:00',
    });
    await prisma.deliverySlot.update({
      where: { id: slotDeliveryFullId },
      data: { bookedCapacity: 1 },
    });

    slotPickupId = await makeSlot({
      type: FulfilmentExecutionType.STORE_PICKUP,
      date: tomorrow,
      cap: 5,
      label: 'Nashik Warehouse Pickup',
      hourStart: '05:00',
      hourEnd: '07:00',
    });
    slotSundayId = await makeSlot({
      type: FulfilmentExecutionType.HOME_DELIVERY,
      date: nextSundayUtcDateString(3),
      cap: 5,
      sunday: true,
      label: 'Sunday Preorder Window',
      hourStart: '04:00',
      hourEnd: '07:00',
    });

    // Only available slots should be returned (slotDeliveryFullId excluded)
    const availRes = await request(app.getHttpServer())
      .get('/api/v1/fulfilment/slots')
      .query({
        postalCode: '422001',
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        date: tomorrow,
      })
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    const availIds = (availRes.body as Array<{ slotId: string }>).map((x) => x.slotId);
    expect(availIds).toContain(slotDeliveryCap1Id);
    expect(availIds).toContain(slotDeliveryOpenId);
    expect(availIds).not.toContain(slotDeliveryFullId);

    // 6. Pricing API: exact weight & distance (6.5 km > 5km => +1 step = 4000 paise)
    const chargeRes = await request(app.getHttpServer())
      .post('/api/v1/fulfilment/delivery-charge')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ orderId: orderPaidHomeId, postalCode: '422001' })
      .expect(200);
    expect(chargeRes.body.totalWeightGrams).toBe(2000);
    expect(chargeRes.body.deliveryChargePaise).toBe(4000);

    // Missing weight SKU -> 409 FULFILMENT_CONFIGURATION_MISSING
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post('/api/v1/fulfilment/delivery-charge')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ orderId: orderMissingWeightId, postalCode: '422001' }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
    );

    // 7. Register delivery agents (active STAFF agent, inactive agent)
    const aRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/agents')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        agentCode: `AG-NSK-A-${Date.now().toString().slice(-4)}`,
        agentType: DeliveryAgentType.STAFF,
        staffUserId: agentAUserId,
        fullName: 'Rohan Kulkarni',
        contactPhone: '+919822001122',
        supportedZones: ['OTHER_ZONE_INITIALLY'],
        supportedFulfilmentTypes: [FulfilmentExecutionType.HOME_DELIVERY],
        warehouseId,
        maxActiveAssignments: 2,
      })
      .expect(201);
    agentAId = aRes.body.id;
    createdAgentIds.push(agentAId);

    const inactRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/agents')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        agentCode: `AG-INACT-${Date.now().toString().slice(-4)}`,
        agentType: DeliveryAgentType.EXTERNAL_PARTNER,
        externalPartnerRef: 'EXT-01',
        fullName: 'Inactive Partner',
        contactPhone: '+919822009999',
        supportedZones: ['NASHIK_CENTRAL'],
        supportedFulfilmentTypes: [FulfilmentExecutionType.HOME_DELIVERY],
        isActive: false,
      })
      .expect(201);
    inactiveAgentId = inactRes.body.id;
    createdAgentIds.push(inactiveAgentId);

    // 8. Banded zone rule, pickup-only vs delivery-only, disabled service area, and blacked-out slot rejection
    const outerPriceRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/pricing-rules')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        ruleName: 'Nashik Outer Banded Rate',
        deliveryZone: 'NASHIK_OUTER',
        baseChargePaise: 5000,
        baseDistanceKm: 10,
        additionalDistanceKmStep: 5,
        additionalDistanceChargePaise: 2000,
        baseWeightGrams: 1000,
        additionalWeightGramsStep: 1000,
        additionalWeightChargePaise: 1500,
        minChargePaise: 3000,
        maxChargePaise: 20000,
        distanceBands: [
          { upToKm: 3, chargePaise: 2500 },
          { upToKm: 8, chargePaise: 4500 },
        ],
        weightBands: [
          { upToGrams: 1000, additionalChargePaise: 0 },
          { upToGrams: 5000, additionalChargePaise: 1200 },
        ],
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      .expect(201);
    createdPricingRuleIds.push(outerPriceRes.body.id);

    const pickupOnlyRuleRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/serviceability')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        postalCode: '422011',
        deliveryZone: 'NASHIK_OUTER',
        city: 'Nashik',
        state: 'Maharashtra',
        warehouseId,
        supportedFulfilmentTypes: [FulfilmentExecutionType.STORE_PICKUP],
        distanceKm: 6.5,
        pricingRuleId: outerPriceRes.body.id,
        minOrderValuePaise: 500000,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      .expect(201);
    createdRuleIds.push(pickupOnlyRuleRes.body.id);

    const pickupOnlyHomeCheck = await request(app.getHttpServer())
      .post('/api/v1/fulfilment/serviceability')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ postalCode: '422011', fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY })
      .expect(200);
    expect(pickupOnlyHomeCheck.body.serviceable).toBe(false);

    const pickupOnlyOkCheck = await request(app.getHttpServer())
      .post('/api/v1/fulfilment/serviceability')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ postalCode: '422011', fulfilmentType: FulfilmentExecutionType.STORE_PICKUP })
      .expect(200);
    expect(pickupOnlyOkCheck.body.serviceable).toBe(true);
    expect(pickupOnlyOkCheck.body.minOrderValuePaise).toBe(500000);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilment/serviceability/${pickupOnlyRuleRes.body.id}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ isActive: false })
      .expect(200);

    const disabledRuleCheck = await request(app.getHttpServer())
      .post('/api/v1/fulfilment/serviceability')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ postalCode: '422011', fulfilmentType: FulfilmentExecutionType.STORE_PICKUP })
      .expect(200);
    expect(disabledRuleCheck.body.serviceable).toBe(false);

    const blackoutSlotRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/slots')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        warehouseId,
        deliveryZone: 'NASHIK_CENTRAL',
        serviceAreaLabel: 'Blackout Slot',
        slotDate: tomorrow,
        startTime: `${tomorrow}T17:00:00.000Z`,
        endTime: `${tomorrow}T19:00:00.000Z`,
        capacity: 5,
        isBlackout: true,
        blackoutReason: 'Public holiday',
      })
      .expect(201);
    createdSlotIds.push(blackoutSlotRes.body.id);

    const availAfterBlackout = await request(app.getHttpServer())
      .get('/api/v1/fulfilment/slots')
      .query({
        postalCode: '422001',
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        date: tomorrow,
      })
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(
      (availAfterBlackout.body as Array<{ slotId: string }>).map((x) => x.slotId),
    ).not.toContain(blackoutSlotRes.body.id);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${orderPaidHomeId}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          addressId: customerAAddressId,
          slotId: blackoutSlotRes.body.id,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_SLOT_UNAVAILABLE,
    );
  }, 30000);

  it('enforces order eligibility, slot concurrency, FEFO stock reservation, agent assignment, and OTP/QR verification', async () => {
    // 1. Unpaid order rejected -> 409 FULFILMENT_NOT_ELIGIBLE
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${orderUnpaidId}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          addressId: customerAAddressId,
          slotId: slotDeliveryOpenId,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
    );

    // 2. Quarantined-only stock blocked cleanly -> 409 FULFILMENT_CAPACITY_EXCEEDED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${orderQuarantinedStockId}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          addressId: customerAAddressId,
          slotId: slotDeliveryOpenId,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
    );

    // 3. Concurrent booking of capacity=1 slot: exactly 1 succeeds, 1 gets 409 FULFILMENT_CAPACITY_EXCEEDED
    const [resA, resB] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/orders/${orderPaidHomeId}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          addressId: customerAAddressId,
          slotId: slotDeliveryCap1Id,
          instructions: 'Ring bell twice',
        }),
      request(app.getHttpServer())
        .post(`/api/v1/orders/${orderPaidConcurrentBId}/fulfilment`)
        .set('Authorization', `Bearer ${customerBToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          slotId: slotDeliveryCap1Id,
        }),
    ]);

    const statuses = [resA.status, resB.status].sort((x, y) => x - y);
    expect(statuses).toEqual([201, 409]);

    // Make sure orderPaidHomeId gets scheduled (if resA lost race, schedule on slotDeliveryOpenId)
    let homeFulfilmentId: string;
    if (resA.status === 201) {
      homeFulfilmentId = resA.body.fulfilmentId;
    } else {
      const retryHome = await request(app.getHttpServer())
        .post(`/api/v1/orders/${orderPaidHomeId}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          addressId: customerAAddressId,
          slotId: slotDeliveryOpenId,
        })
        .expect(201);
      homeFulfilmentId = retryHome.body.fulfilmentId;
    }

    const cap1SlotAfter = await prisma.deliverySlot.findUniqueOrThrow({
      where: { id: slotDeliveryCap1Id },
    });
    expect(cap1SlotAfter.bookedCapacity).toBe(1);

    // 4. Customer B cannot view Customer A fulfilment -> 404
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${orderPaidHomeId}/fulfilment`)
        .set('Authorization', `Bearer ${customerBToken}`),
      404,
      FULFILMENT_ERROR_CODES.FULFILMENT_ORDER_NOT_FOUND,
    );

    // 5. Idempotent re-POST for same order & slot returns existing without duplicating slot booking
    const idempHome = await request(app.getHttpServer())
      .post(`/api/v1/orders/${orderPaidHomeId}/fulfilment`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        addressId: customerAAddressId,
        slotId: resA.status === 201 ? slotDeliveryCap1Id : slotDeliveryOpenId,
      })
      .expect(201);
    expect(idempHome.body.fulfilmentId).toBe(homeFulfilmentId);

    // 6. Warehouse prep: PROCESSING -> PACKED (commits FEFO stock once)
    const beforeBal = await prisma.inventoryBalance.findFirstOrThrow({
      where: { warehouseId, productVariantId: variantKgId },
    });
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${homeFulfilmentId}`)
      .set('Authorization', `Bearer ${warehouseStaffToken}`)
      .send({ status: FulfilmentLifecycleStatus.PROCESSING, reason: 'Started picking' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${homeFulfilmentId}`)
      .set('Authorization', `Bearer ${warehouseStaffToken}`)
      .send({ status: FulfilmentLifecycleStatus.PACKED, reason: 'Packed order' })
      .expect(200);

    const afterPackBal = await prisma.inventoryBalance.findFirstOrThrow({
      where: { id: beforeBal.id },
    });
    expect(afterPackBal.onHandQuantity).toBe(beforeBal.onHandQuantity - 2);
    expect(afterPackBal.reservedQuantity).toBe(beforeBal.reservedQuantity - 2);

    // 7. Automatic assignment with no eligible agent in NASHIK_CENTRAL -> assigned=false + staff alert
    const autoNone = await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/${homeFulfilmentId}/assign`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ assignmentType: 'AUTOMATIC', reason: 'Auto dispatch attempt' })
      .expect(200);
    expect(autoNone.body.assigned).toBe(false);

    // Manual assignment to inactive agent -> 409
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/fulfilments/${homeFulfilmentId}/assign`)
        .set('Authorization', `Bearer ${mainAdminToken}`)
        .send({ assignmentType: 'MANUAL', agentId: inactiveAgentId, reason: 'Try inactive' }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_ASSIGNMENT_INVALID,
    );

    // Enable NASHIK_CENTRAL on Agent A and assign automatically
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilment/agents/${agentAId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ supportedZones: ['NASHIK_CENTRAL'] })
      .expect(200);

    const assignedRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/${homeFulfilmentId}/assign`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ assignmentType: 'AUTOMATIC', reason: 'Dispatch to Nashik agent' })
      .expect(200);
    expect(assignedRes.body.assigned).toBe(true);
    const assignmentId = assignedRes.body.assignmentId as string;

    // Agent A views own assignment; Agent B sees empty list and gets 403 updating Agent A assignment
    const myList = await request(app.getHttpServer())
      .get('/api/v1/delivery/assignments')
      .set('Authorization', `Bearer ${deliveryAgentAToken}`)
      .expect(200);
    expect(myList.body.some((a: { assignmentId: string }) => a.assignmentId === assignmentId)).toBe(
      true,
    );

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch(`/api/v1/delivery/assignments/${assignmentId}/status`)
        .set('Authorization', `Bearer ${deliveryAgentBToken}`)
        .send({ status: FulfilmentLifecycleStatus.OUT_FOR_DELIVERY }),
      403,
      FULFILMENT_ERROR_CODES.FULFILMENT_AGENT_ASSIGNMENT_REQUIRED,
    );

    // Capture ephemeral OTP issued when Agent A moves to OUT_FOR_DELIVERY (never exposed in HTTP or DB!)
    let capturedOtp = '';
    const unsubscribe = notificationService.registerOtpObserver((p) => {
      if (p.fulfilmentId === homeFulfilmentId) {
        capturedOtp = p.plaintextOtp;
      }
    });

    try {
      await request(app.getHttpServer())
        .patch(`/api/v1/delivery/assignments/${assignmentId}/status`)
        .set('Authorization', `Bearer ${deliveryAgentAToken}`)
        .send({ status: FulfilmentLifecycleStatus.OUT_FOR_DELIVERY, note: 'On the way' })
        .expect(200);
    } finally {
      unsubscribe();
    }

    expect(capturedOtp).toMatch(/^\d{6}$/);
    const storedVerif = await prisma.deliveryVerification.findFirstOrThrow({
      where: { fulfilmentId: homeFulfilmentId, method: DeliveryVerificationMethod.OTP },
      orderBy: { createdAt: 'desc' },
    });
    expect(storedVerif.codeHash).not.toContain(capturedOtp);

    // Agent cannot mark DELIVERED directly without verification -> 409
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch(`/api/v1/delivery/assignments/${assignmentId}/status`)
        .set('Authorization', `Bearer ${deliveryAgentAToken}`)
        .send({ status: FulfilmentLifecycleStatus.DELIVERED }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_INVALID_STATUS_TRANSITION,
    );

    // Wrong OTP -> 409
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/fulfilments/${homeFulfilmentId}/verify`)
        .set('Authorization', `Bearer ${deliveryAgentAToken}`)
        .send({ verificationMethod: DeliveryVerificationMethod.OTP, verificationCode: '000000' }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_FAILED,
    );

    // Valid OTP by assigned Agent A -> 200 DELIVERED + Order synchronized + completion notification emitted
    const verifyOk = await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/${homeFulfilmentId}/verify`)
      .set('Authorization', `Bearer ${deliveryAgentAToken}`)
      .send({ verificationMethod: DeliveryVerificationMethod.OTP, verificationCode: capturedOtp })
      .expect(200);
    expect(verifyOk.body.status).toBe(FulfilmentLifecycleStatus.DELIVERED);

    const updatedOrder = await prisma.customerOrder.findUniqueOrThrow({
      where: { id: orderPaidHomeId },
    });
    expect(updatedOrder.orderStatus).toBe(OrderStatus.DELIVERED);

    // OTP reuse / duplicate completion -> 409 FULFILMENT_ALREADY_COMPLETED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/fulfilments/${homeFulfilmentId}/verify`)
        .set('Authorization', `Bearer ${deliveryAgentAToken}`)
        .send({
          verificationMethod: DeliveryVerificationMethod.OTP,
          verificationCode: capturedOtp,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_ALREADY_COMPLETED,
    );

    // 8. Guest STORE_PICKUP + QR Verification
    // Guest cannot access Customer A order -> 404
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .get(`/api/v1/orders/${orderPaidHomeId}/fulfilment`)
        .set('x-guest-order-token', guestToken),
      404,
      FULFILMENT_ERROR_CODES.FULFILMENT_ORDER_NOT_FOUND,
    );

    const guestSched = await request(app.getHttpServer())
      .post(`/api/v1/orders/${guestPickupOrderId}/fulfilment`)
      .set('x-guest-order-token', guestToken)
      .send({
        fulfilmentType: FulfilmentExecutionType.STORE_PICKUP,
        pickupWarehouseId: warehouseId,
        slotId: slotPickupId,
      })
      .expect(201);
    expect(guestSched.body.deliveryChargePaise).toBe(0);
    const pickupFulfilmentId = guestSched.body.fulfilmentId as string;

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${pickupFulfilmentId}`)
      .set('Authorization', `Bearer ${warehouseStaffToken}`)
      .send({ status: FulfilmentLifecycleStatus.PACKED, reason: 'Packed for pickup' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${pickupFulfilmentId}`)
      .set('Authorization', `Bearer ${warehouseStaffToken}`)
      .send({ status: FulfilmentLifecycleStatus.READY_FOR_PICKUP, reason: 'Ready at counter' })
      .expect(200);

    const qrRes = await request(app.getHttpServer())
      .post(`/api/v1/orders/${guestPickupOrderId}/fulfilment/verification-code`)
      .set('x-guest-order-token', guestToken)
      .send({ verificationMethod: DeliveryVerificationMethod.QR })
      .expect(200);
    expect(qrRes.body.qrPayload).toMatch(/^kfqr_/);

    const qrVerify = await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/${pickupFulfilmentId}/verify`)
      .set('Authorization', `Bearer ${warehouseStaffToken}`)
      .send({
        verificationMethod: DeliveryVerificationMethod.QR,
        verificationCode: qrRes.body.qrPayload,
      })
      .expect(200);
    expect(qrVerify.body.status).toBe(FulfilmentLifecycleStatus.PICKED_UP);

    // Replay QR blocked -> 409
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/fulfilments/${pickupFulfilmentId}/verify`)
        .set('Authorization', `Bearer ${warehouseStaffToken}`)
        .send({
          verificationMethod: DeliveryVerificationMethod.QR,
          verificationCode: qrRes.body.qrPayload,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_ALREADY_COMPLETED,
    );
  }, 30000);

  it('handles failed deliveries, atomic rescheduling rollback, support escalation, Sunday preorders, and Swagger', async () => {
    // 1. Create a fresh paid order for failure/reschedule/escalation testing
    const suffix = Date.now().toString().slice(-6);
    const vKg = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantKgId } });
    const ordFail = await prisma.customerOrder.create({
      data: {
        orderNumber: `KISAN-FUL-FAIL-${suffix}`,
        customerId: customerAId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.CONFIRMED,
        currency: 'INR',
        productSubtotalPaise: vKg.sellingPricePaise,
        totalPayablePaise: vKg.sellingPricePaise,
        items: {
          create: {
            productVariantId: vKg.id,
            skuSnapshot: vKg.sku,
            productNameSnapshot: 'Ghee',
            variantNameSnapshot: vKg.variantName,
            packageSizeSnapshot: '1 KG',
            unitSellingPricePaise: vKg.sellingPricePaise,
            quantity: 1,
            lineSubtotalPaise: vKg.sellingPricePaise,
            finalLineTotalPaise: vKg.sellingPricePaise,
            productSnapshot: {},
          },
        },
        addressSnapshot: {
          create: {
            recipientName: 'Aarav',
            mobileNumber: '+918720000000',
            addressLine1: 'College Road',
            city: 'Nashik',
            state: 'Maharashtra',
            pinCode: '422001',
          },
        },
        payments: {
          create: {
            paymentReference: `PAY-FAIL-${suffix}`,
            customerId: customerAId,
            provider: PaymentProvider.MOCK,
            paymentMethod: PaymentMethod.UPI,
            status: PaymentStatus.CAPTURED,
            expectedAmountPaise: vKg.sellingPricePaise,
            capturedAmountPaise: vKg.sellingPricePaise,
            completedAt: new Date(),
          },
        },
      },
    });
    createdOrderIds.push(ordFail.id);

    const schedFail = await request(app.getHttpServer())
      .post(`/api/v1/orders/${ordFail.id}/fulfilment`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        addressId: customerAAddressId,
        slotId: slotDeliveryOpenId,
      })
      .expect(201);
    const failFulfilmentId = schedFail.body.fulfilmentId as string;

    const openBookedBeforeResched = (
      await prisma.deliverySlot.findUniqueOrThrow({ where: { id: slotDeliveryOpenId } })
    ).bookedCapacity;

    // Reschedule to FULL slot -> 409 and preserves original slot reservation!
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${ordFail.id}/fulfilment/reschedule`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ newSlotId: slotDeliveryFullId, reason: 'Try full slot' }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_CAPACITY_EXCEEDED,
    );
    const openBookedAfterFailedResched = (
      await prisma.deliverySlot.findUniqueOrThrow({ where: { id: slotDeliveryOpenId } })
    ).bookedCapacity;
    expect(openBookedAfterFailedResched).toBe(openBookedBeforeResched);

    // Valid customer reschedule releases old slot capacity and reserves new slot atomically
    const tomorrowStr = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const altSlotRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/slots')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        warehouseId,
        deliveryZone: 'NASHIK_CENTRAL',
        serviceAreaLabel: 'Nashik Evening Reschedule Slot',
        slotDate: tomorrowStr,
        startTime: `${tomorrowStr}T14:00:00.000Z`,
        endTime: `${tomorrowStr}T16:00:00.000Z`,
        capacity: 3,
      })
      .expect(201);
    const altSlotId = altSlotRes.body.id as string;
    createdSlotIds.push(altSlotId);

    const validResched = await request(app.getHttpServer())
      .post(`/api/v1/orders/${ordFail.id}/fulfilment/reschedule`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({ newSlotId: altSlotId, reason: 'Customer prefers evening window' })
      .expect(200);
    expect(validResched.body.status).toBe(FulfilmentLifecycleStatus.RESCHEDULED);
    expect(validResched.body.rescheduleCount).toBe(1);

    const openBookedAfterValidResched = (
      await prisma.deliverySlot.findUniqueOrThrow({ where: { id: slotDeliveryOpenId } })
    ).bookedCapacity;
    const altSlotAfterValidResched = (
      await prisma.deliverySlot.findUniqueOrThrow({ where: { id: altSlotId } })
    ).bookedCapacity;
    expect(openBookedAfterValidResched).toBe(openBookedBeforeResched - 1);
    expect(altSlotAfterValidResched).toBe(1);

    // Move to OUT_FOR_DELIVERY then record 3 delivery failures (maxDeliveryAttempts=3)
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${failFulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: FulfilmentLifecycleStatus.PACKED, reason: 'Packed' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${failFulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: FulfilmentLifecycleStatus.DISPATCHED, reason: 'Dispatched' })
      .expect(200);

    // Attempt #1
    await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/${failFulfilmentId}/failure`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: DeliveryFailureReason.CUSTOMER_UNAVAILABLE, note: 'Gate locked' })
      .expect(200);

    // Re-dispatch & record Attempt #2 and #3 -> Support escalation triggered without cancelling order
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${failFulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: FulfilmentLifecycleStatus.ASSIGNED, reason: 'Retry' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${failFulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: FulfilmentLifecycleStatus.OUT_FOR_DELIVERY, reason: 'Retry OFD' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/${failFulfilmentId}/failure`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: DeliveryFailureReason.INCORRECT_ADDRESS })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${failFulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: FulfilmentLifecycleStatus.ASSIGNED, reason: 'Final retry' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${failFulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: FulfilmentLifecycleStatus.OUT_FOR_DELIVERY, reason: 'Final OFD' })
      .expect(200);
    const escRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/${failFulfilmentId}/failure`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ reason: DeliveryFailureReason.CUSTOMER_UNAVAILABLE, note: 'Final attempt failed' })
      .expect(200);
    expect(escRes.body.nextEligibleAction).toBe('SUPPORT_ESCALATION_REQUIRED');
    expect(typeof escRes.body.escalationSupportTicketId).toBe('string');

    // Verify order is NOT auto-cancelled and payment NOT auto-refunded
    const intactOrder = await prisma.customerOrder.findUniqueOrThrow({ where: { id: ordFail.id } });
    expect(intactOrder.orderStatus).not.toBe(OrderStatus.CANCELLED);

    // 2. Sunday Preorder: missing config -> 409 FULFILMENT_CONFIGURATION_MISSING
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${sundayOrderPreCutoffId}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          addressId: customerAAddressId,
          slotId: slotSundayId,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
    );

    // Non-MAIN_ADMIN attempting Sunday preorder config update -> 403 FULFILMENT_MAIN_ADMIN_REQUIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .patch('/api/v1/admin/fulfilment/sunday-preorder/config')
        .set('Authorization', `Bearer ${opsManagerToken}`)
        .send({
          sundayPreorderEnabled: true,
          preorderCutoffWeekday: 5,
          preorderCutoffTime: '18:00',
        }),
      403,
      FULFILMENT_ERROR_CODES.FULFILMENT_MAIN_ADMIN_REQUIRED,
    );

    // MAIN_ADMIN configures Sunday preorder (Friday 18:00 Asia/Kolkata cutoff)
    await request(app.getHttpServer())
      .patch('/api/v1/admin/fulfilment/sunday-preorder/config')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        sundayPreorderEnabled: true,
        preorderTimezone: 'Asia/Kolkata',
        preorderCutoffWeekday: 5,
        preorderCutoffTime: '18:00',
        preorderPrepOffsetDays: 1,
      })
      .expect(200);

    // Pre-cutoff Sunday preorder schedules cleanly
    const sunOk = await request(app.getHttpServer())
      .post(`/api/v1/orders/${sundayOrderPreCutoffId}/fulfilment`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        addressId: customerAAddressId,
        slotId: slotSundayId,
      })
      .expect(201);
    expect(sunOk.body.isSundayPreorder).toBe(true);

    // Post-cutoff Sunday preorder slot & customer rejection -> 409 FULFILMENT_CUTOFF_PASSED
    const pastSundaySlot = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/slots')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        warehouseId,
        deliveryZone: 'NASHIK_CENTRAL',
        serviceAreaLabel: 'Past Cutoff Sunday Slot',
        slotDate: pastOrCurrentSundayUtcDateString(),
        startTime: `${pastOrCurrentSundayUtcDateString()}T04:00:00.000Z`,
        endTime: `${pastOrCurrentSundayUtcDateString()}T07:00:00.000Z`,
        capacity: 5,
        isSundayPreorderSlot: true,
      })
      .expect(201);
    createdSlotIds.push(pastSundaySlot.body.id);

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${sundayOrderPostCutoffId}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          addressId: customerAAddressId,
          slotId: pastSundaySlot.body.id,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_CUTOFF_PASSED,
    );

    // Customer trying override flag -> 403 FULFILMENT_MAIN_ADMIN_REQUIRED
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${sundayOrderPostCutoffId}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          addressId: customerAAddressId,
          slotId: pastSundaySlot.body.id,
          overrideSundayCutoff: true,
          overrideReason: 'Attempt customer bypass',
        }),
      403,
      FULFILMENT_ERROR_CODES.FULFILMENT_MAIN_ADMIN_REQUIRED,
    );

    // MAIN_ADMIN override with audit reason succeeds -> 201
    const overrideRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/orders/${sundayOrderPostCutoffId}/schedule`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        slotId: pastSundaySlot.body.id,
        overrideSundayCutoff: true,
        overrideReason: 'MAIN_ADMIN approved late Sunday preorder exception',
      })
      .expect(201);
    expect(overrideRes.body.isSundayPreorder).toBe(true);

    // 3. Verify Swagger documents Task 17 endpoints
    const docsRes = await request(app.getHttpServer()).get('/api/v1/docs-json').expect(200);
    const paths = Object.keys(docsRes.body.paths ?? {});
    expect(paths).toContain('/api/v1/fulfilment/serviceability');
    expect(paths).toContain('/api/v1/fulfilment/slots');
    expect(paths).toContain('/api/v1/fulfilment/delivery-charge');
    expect(paths).toContain('/api/v1/orders/{orderId}/fulfilment');
    expect(paths).toContain('/api/v1/orders/{orderId}/fulfilment/reschedule');
    expect(paths).toContain('/api/v1/delivery/assignments');
    expect(paths).toContain('/api/v1/admin/fulfilments');
    expect(paths).toContain('/api/v1/admin/fulfilment/sunday-preorder/config');
  }, 30000);

  it('enforces minOrderValuePaise, preserves pricing snapshot on rule change, releases cancelled slot capacity, and enforces OTP expiry & attempt limits', async () => {
    const suffix = Date.now().toString().slice(-6);
    const vKg = await prisma.productVariant.findUniqueOrThrow({ where: { id: variantKgId } });

    const makeOrderForPin = async (tag: string, pinCode: string) => {
      const ord = await prisma.customerOrder.create({
        data: {
          orderNumber: `KISAN-FUL-${tag}-${suffix}`,
          customerId: customerAId,
          orderType: OrderType.DAILY,
          orderStatus: OrderStatus.CONFIRMED,
          currency: 'INR',
          productSubtotalPaise: vKg.sellingPricePaise,
          totalPayablePaise: vKg.sellingPricePaise,
          items: {
            create: {
              productVariantId: vKg.id,
              skuSnapshot: vKg.sku,
              productNameSnapshot: 'Ghee',
              variantNameSnapshot: vKg.variantName,
              packageSizeSnapshot: '1 KG',
              unitSellingPricePaise: vKg.sellingPricePaise,
              quantity: 1,
              lineSubtotalPaise: vKg.sellingPricePaise,
              finalLineTotalPaise: vKg.sellingPricePaise,
              productSnapshot: {},
            },
          },
          addressSnapshot: {
            create: {
              recipientName: 'Aarav',
              mobileNumber: '+918720000000',
              addressLine1: 'College Road',
              city: 'Nashik',
              state: 'Maharashtra',
              pinCode,
            },
          },
          payments: {
            create: {
              paymentReference: `PAY-${tag}-${suffix}`,
              customerId: customerAId,
              provider: PaymentProvider.MOCK,
              paymentMethod: PaymentMethod.UPI,
              status: PaymentStatus.CAPTURED,
              expectedAmountPaise: vKg.sellingPricePaise,
              capturedAmountPaise: vKg.sellingPricePaise,
              completedAt: new Date(),
            },
          },
        },
      });
      createdOrderIds.push(ord.id);
      return ord;
    };

    // 1. minOrderValuePaise enforcement blocks under-threshold order -> 409 FULFILMENT_NOT_ELIGIBLE
    const minValRuleRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/serviceability')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        postalCode: '422003',
        deliveryZone: 'NASHIK_CENTRAL',
        city: 'Nashik',
        state: 'Maharashtra',
        warehouseId,
        supportedFulfilmentTypes: [FulfilmentExecutionType.HOME_DELIVERY],
        distanceKm: 6.5,
        pricingRuleId,
        minOrderValuePaise: vKg.sellingPricePaise + 50000,
        effectiveFrom: '2026-01-01T00:00:00.000Z',
      })
      .expect(201);
    createdRuleIds.push(minValRuleRes.body.id);

    const ordUnderMin = await makeOrderForPin('MIN', '422003');
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${ordUnderMin.id}/fulfilment`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
          slotId: slotDeliveryOpenId,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_NOT_ELIGIBLE,
    );

    // 2. Confirmed-order pricing snapshot stays unchanged when pricing rule updates + CANCELLED releases slot
    const tomorrowStr = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const cancelSlotRes = await request(app.getHttpServer())
      .post('/api/v1/admin/fulfilment/slots')
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        warehouseId,
        deliveryZone: 'NASHIK_CENTRAL',
        serviceAreaLabel: 'Nashik Cancel Release Test Slot',
        slotDate: tomorrowStr,
        startTime: `${tomorrowStr}T15:00:00.000Z`,
        endTime: `${tomorrowStr}T17:00:00.000Z`,
        capacity: 2,
      })
      .expect(201);
    const cancelSlotId = cancelSlotRes.body.id as string;
    createdSlotIds.push(cancelSlotId);

    const ordSnap = await makeOrderForPin('SNAP', '422001');
    const snapSched = await request(app.getHttpServer())
      .post(`/api/v1/orders/${ordSnap.id}/fulfilment`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        addressId: customerAAddressId,
        slotId: cancelSlotId,
      })
      .expect(201);
    expect(snapSched.body.deliveryChargePaise).toBe(4000);
    const snapFulfilmentId = snapSched.body.fulfilmentId as string;

    // Update pricing rule baseChargePaise -> existing order fulfilment keeps 4000 paise snapshot
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilment/pricing-rules/${pricingRuleId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ baseChargePaise: 9500, minChargePaise: 9500 })
      .expect(200);

    const fetchedSnap = await request(app.getHttpServer())
      .get(`/api/v1/orders/${ordSnap.id}/fulfilment`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(fetchedSnap.body.deliveryChargePaise).toBe(4000);

    // Restore pricing rule and cancel snapFulfilment -> bookedCapacity returns from 1 to 0
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilment/pricing-rules/${pricingRuleId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ baseChargePaise: 3000, minChargePaise: 2500 })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${snapFulfilmentId}`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ status: FulfilmentLifecycleStatus.CANCELLED, reason: 'Cancelled before dispatch' })
      .expect(200);

    const cancelSlotAfter = await prisma.deliverySlot.findUniqueOrThrow({
      where: { id: cancelSlotId },
    });
    expect(cancelSlotAfter.bookedCapacity).toBe(0);

    // 3. OTP expiry (FULFILMENT_VERIFICATION_EXPIRED) & max failed attempt lockout
    const ordOtp = await makeOrderForPin('OTPLK', '422001');
    const otpSched = await request(app.getHttpServer())
      .post(`/api/v1/orders/${ordOtp.id}/fulfilment`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        fulfilmentType: FulfilmentExecutionType.HOME_DELIVERY,
        addressId: customerAAddressId,
        slotId: cancelSlotId,
      })
      .expect(201);
    const otpFulfilmentId = otpSched.body.fulfilmentId as string;

    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${otpFulfilmentId}`)
      .set('Authorization', `Bearer ${warehouseStaffToken}`)
      .send({ status: FulfilmentLifecycleStatus.PROCESSING, reason: 'Start packing' })
      .expect(200);
    await request(app.getHttpServer())
      .patch(`/api/v1/admin/fulfilments/${otpFulfilmentId}`)
      .set('Authorization', `Bearer ${warehouseStaffToken}`)
      .send({ status: FulfilmentLifecycleStatus.PACKED, reason: 'Packed' })
      .expect(200);

    const otpAssign = await request(app.getHttpServer())
      .post(`/api/v1/admin/fulfilments/${otpFulfilmentId}/assign`)
      .set('Authorization', `Bearer ${mainAdminToken}`)
      .send({ assignmentType: 'MANUAL', agentId: agentAId, reason: 'Assign for OTP test' })
      .expect(200);

    await request(app.getHttpServer())
      .patch(`/api/v1/delivery/assignments/${otpAssign.body.assignmentId}/status`)
      .set('Authorization', `Bearer ${deliveryAgentAToken}`)
      .send({ status: FulfilmentLifecycleStatus.OUT_FOR_DELIVERY, note: 'On the way' })
      .expect(200);

    // Expire the active OTP challenge -> 409 FULFILMENT_VERIFICATION_EXPIRED
    const initialChallenge = await prisma.deliveryVerification.findFirstOrThrow({
      where: {
        fulfilmentId: otpFulfilmentId,
        method: DeliveryVerificationMethod.OTP,
        status: DeliveryVerificationStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
    });
    await prisma.deliveryVerification.update({
      where: { id: initialChallenge.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/fulfilments/${otpFulfilmentId}/verify`)
        .set('Authorization', `Bearer ${deliveryAgentAToken}`)
        .send({ verificationMethod: DeliveryVerificationMethod.OTP, verificationCode: '123456' }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_EXPIRED,
    );

    // Issue fresh OTP and capture real OTP, then exhaust maxFailedAttempts
    let freshOtp = '';
    const unsubOtp = notificationService.registerOtpObserver((p) => {
      if (p.fulfilmentId === otpFulfilmentId) {
        freshOtp = p.plaintextOtp;
      }
    });
    try {
      await request(app.getHttpServer())
        .post(`/api/v1/orders/${ordOtp.id}/fulfilment/verification-code`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ verificationMethod: DeliveryVerificationMethod.OTP })
        .expect(200);
    } finally {
      unsubOtp();
    }
    expect(freshOtp).toMatch(/^\d{6}$/);

    const freshChallenge = await prisma.deliveryVerification.findFirstOrThrow({
      where: {
        fulfilmentId: otpFulfilmentId,
        method: DeliveryVerificationMethod.OTP,
        status: DeliveryVerificationStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
    });

    const wrongOtp = freshOtp === '000000' ? '111111' : '000000';
    for (let i = 0; i < freshChallenge.maxFailedAttempts; i += 1) {
      expectErrorEnvelope(
        await request(app.getHttpServer())
          .post(`/api/v1/admin/fulfilments/${otpFulfilmentId}/verify`)
          .set('Authorization', `Bearer ${deliveryAgentAToken}`)
          .send({
            verificationMethod: DeliveryVerificationMethod.OTP,
            verificationCode: wrongOtp,
          }),
        409,
        FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_FAILED,
      );
    }

    const lockedChallenge = await prisma.deliveryVerification.findUniqueOrThrow({
      where: { id: freshChallenge.id },
    });
    expect(lockedChallenge.status).toBe(DeliveryVerificationStatus.FAILED);
    expect(lockedChallenge.failedAttemptCount).toBe(freshChallenge.maxFailedAttempts);

    // Even the real OTP is now rejected because the challenge was locked/failed
    expectErrorEnvelope(
      await request(app.getHttpServer())
        .post(`/api/v1/admin/fulfilments/${otpFulfilmentId}/verify`)
        .set('Authorization', `Bearer ${deliveryAgentAToken}`)
        .send({
          verificationMethod: DeliveryVerificationMethod.OTP,
          verificationCode: freshOtp,
        }),
      409,
      FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_FAILED,
    );
  }, 30000);
});
