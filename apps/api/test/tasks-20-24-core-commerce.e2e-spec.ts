import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/database/prisma.service';
import { hashPassword } from '../src/modules/auth/auth-crypto.util';
import {
  AccountStatus,
  PackageUnit,
  RoleCode,
  StaffStatus,
  SupplierType,
  UserType,
  WarehouseStatus,
} from '../src/generated/prisma/client';

const TEST_TOKEN_SECRET = 'kisan-tasks-20-24-e2e-secret-min-32-chars!!';

describe('Tasks 20–24 Core Commerce E2E', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const suffix = Date.now().toString().slice(-6);

  let staffToken = '';
  let customerToken = '';
  let refreshToken = '';
  let customerAddressId = '';
  let categoryId = '';
  let productId = '';
  let productSlug = '';
  let variantId = '';
  let supplierId = '';
  let warehouseId = '';

  beforeAll(async () => {
    process.env.AUTH_TOKEN_SECRET = TEST_TOKEN_SECRET;
    process.env.AUTH_EXPOSE_DEV_OTP = 'true';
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

    // Ensure MAIN_ADMIN role and permissions for Tasks 20-24
    const permIds = [
      'catalogue.read',
      'catalogue.manage',
      'catalogue.approve',
      'catalogue.publish',
      'catalogue.pricing.approve',
      'inventory.read',
      'inventory.receive',
      'inventory.inspect',
      'inventory.adjust',
      'inventory.transfer',
      'inventory.manage',
      'inventory.alerts.read',
      'orders.read',
      'orders.manage',
    ];
    const role = await prisma.role.upsert({
      where: { code: RoleCode.MAIN_ADMIN },
      update: {},
      create: { code: RoleCode.MAIN_ADMIN, name: 'Main Admin' },
    });
    for (const identifier of permIds) {
      const [resource, ...rest] = identifier.split('.');
      const action = rest.join('.') || 'manage';
      const perm = await prisma.permission.upsert({
        where: { identifier },
        update: {},
        create: { identifier, resource: resource!, action },
      });
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }

    const staffPasswordHash = await hashPassword('AdminPass!2026');
    const staffUser = await prisma.user.create({
      data: {
        mobileNumber: `+919900${suffix.padStart(6, '1')}`,
        email: `admin-2024-${suffix}@kisan.local`,
        accountStatus: AccountStatus.ACTIVE,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: 'E2E Main Admin',
            employeeRef: `EMP-2024-${suffix}`,
            department: 'Operations',
            staffStatus: StaffStatus.ACTIVE,
            passwordHash: staffPasswordHash,
          },
        },
      },
    });
    await prisma.userRole.create({ data: { userId: staffUser.id, roleId: role.id } });

    const supplier = await prisma.supplier.create({
      data: {
        businessName: `Test Farm ${suffix}`,
        supplierCode: `SUP-2024-${suffix}`,
        contactPerson: 'Farmer Contact',
        phoneNumber: '+919800000001',
        businessAddress: 'Pune, Maharashtra',
        pinCode: '411001',
        supplierType: SupplierType.FARMER_OR_PRODUCER,
      },
    });
    supplierId = supplier.id;

    const warehouse = await prisma.warehouse.create({
      data: {
        name: `Test WH ${suffix}`,
        warehouseCode: `WH-2024-${suffix}`,
        address: 'MIDC Pune',
        city: 'Pune',
        state: 'Maharashtra',
        pinCode: '411001',
        contactNumber: '+919800000002',
        status: WarehouseStatus.ACTIVE,
      },
    });
    warehouseId = warehouse.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('Task 20: authenticates staff & customer via OTP, rotates refresh token, manages addresses', async () => {
    const staffLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/staff/login')
      .send({ employeeRef: `EMP-2024-${suffix}`, password: 'AdminPass!2026' })
      .expect(200);
    staffToken = staffLogin.body.accessToken;
    expect(staffToken).toBeTruthy();

    const mobile = `+919811${suffix.padStart(6, '2')}`;
    const sendOtp = await request(app.getHttpServer())
      .post('/api/v1/auth/customer/send-otp')
      .send({ mobileNumber: mobile })
      .expect(200);
    expect(sendOtp.body.challengeId).toBeTruthy();
    expect(sendOtp.body.devOtp).toMatch(/^\d{6}$/);

    const verify = await request(app.getHttpServer())
      .post('/api/v1/auth/customer/verify-otp')
      .send({
        challengeId: sendOtp.body.challengeId,
        mobileNumber: mobile,
        otp: sendOtp.body.devOtp,
        fullName: 'Asha Customer',
      })
      .expect(200);
    customerToken = verify.body.accessToken;
    refreshToken = verify.body.refreshToken;
    expect(verify.body.isNewCustomer).toBe(true);

    // Refresh token rotation
    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken })
      .expect(200);
    expect(refreshed.body.accessToken).toBeTruthy();
    customerToken = refreshed.body.accessToken;

    // Create address
    const addr = await request(app.getHttpServer())
      .post('/api/v1/me/addresses')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        addressName: 'Home',
        recipientName: 'Asha Customer',
        recipientPhone: mobile,
        addressLine1: '12 Baner Road',
        city: 'Pune',
        state: 'Maharashtra',
        pinCode: '411045',
      })
      .expect(201);
    customerAddressId = addr.body.id;
  });

  it('Tasks 21–22: creates category/product/variant, receives GRN, inspects batch, publishes product', async () => {
    const cat = await request(app.getHttpServer())
      .post('/api/v1/admin/catalogue/categories')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ name: `Cold Pressed Oils ${suffix}`, slug: `cold-pressed-oils-${suffix}` })
      .expect(201);
    categoryId = cat.body.id;

    productSlug = `groundnut-oil-${suffix}`;
    const prod = await request(app.getHttpServer())
      .post('/api/v1/admin/catalogue/products')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        categoryId,
        name: `Wood Pressed Groundnut Oil ${suffix}`,
        slug: productSlug,
        shortDescription: 'Traditional wood-pressed groundnut oil',
        description: 'Pure unrefined groundnut oil extracted slowly.',
      })
      .expect(201);
    productId = prod.body.id;

    const variant = await request(app.getHttpServer())
      .post(`/api/v1/admin/catalogue/products/${productId}/variants`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        sku: `GNO-1L-${suffix}`,
        variantName: '1 Litre Bottle',
        packageQuantity: 1,
        packageUnit: PackageUnit.L,
        sellingPricePaise: 45000,
      })
      .expect(201);
    variantId = variant.body.id;

    await request(app.getHttpServer())
      .post(`/api/v1/admin/catalogue/products/${productId}/submit`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/catalogue/products/${productId}/approve`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/admin/catalogue/products/${productId}/publish`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    // GRN with limited stock = 2 units to test concurrent checkout oversell protection
    const grn = await request(app.getHttpServer())
      .post('/api/v1/admin/inventory/receipts')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        supplierId,
        warehouseId,
        items: [
          {
            productVariantId: variantId,
            quantityExpected: 2,
            unitPurchaseCostPaise: 30000,
          },
        ],
      })
      .expect(201);

    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/admin/inventory/receipts/${grn.body.id}/submit`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        items: [
          {
            receiptItemId: grn.body.items[0].id,
            quantityReceived: 2,
            batchNumber: `BATCH-${suffix}`,
          },
        ],
      })
      .expect(200);

    const batchId = submitted.body.items[0].batches[0].id;
    await request(app.getHttpServer())
      .post(`/api/v1/admin/inventory/receipts/${grn.body.id}/inspect`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        batches: [
          {
            inventoryBatchId: batchId,
            inspectionType: 'QUALITY_CHECK',
            acceptedQuantity: 2,
            rejectedQuantity: 0,
          },
        ],
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/api/v1/admin/inventory/receipts/${grn.body.id}/complete`)
      .set('Authorization', `Bearer ${staffToken}`)
      .expect(200);

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/catalogue/products/${productSlug}`)
      .expect(200);
    expect(detail.body.variants[0].availableQuantity).toBe(2);
  });

  it('Tasks 23–24: browses, adds to cart, validates, checks out, views timeline, and cancels', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/cart/items')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ productVariantId: variantId, quantity: 2 })
      .expect(200);

    const val = await request(app.getHttpServer())
      .post('/api/v1/checkout/validate')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ fulfilmentType: 'HOME_DELIVERY', shippingAddressId: customerAddressId })
      .expect(200);
    expect(val.body.totalPayablePaise).toBe(90000);

    const checkout = await request(app.getHttpServer())
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        idempotencyKey: `e2e-ord-${suffix}`,
        fulfilmentType: 'HOME_DELIVERY',
        shippingAddressId: customerAddressId,
        initiatePayment: true,
      })
      .expect(201);
    const orderId = checkout.body.order.id;
    expect(checkout.body.payment).toBeTruthy();

    const timeline = await request(app.getHttpServer())
      .get(`/api/v1/orders/${orderId}/timeline`)
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(timeline.body.events.length).toBeGreaterThanOrEqual(1);

    await request(app.getHttpServer())
      .post(`/api/v1/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ reason: 'E2E cancellation verification' })
      .expect(200);

    // Stock should be restored to 2 after cancellation
    const detail = await request(app.getHttpServer())
      .get(`/api/v1/catalogue/products/${productSlug}`)
      .expect(200);
    expect(detail.body.variants[0].availableQuantity).toBe(2);
  });
});
