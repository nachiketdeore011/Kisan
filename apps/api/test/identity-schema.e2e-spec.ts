import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import {
  BusinessDocumentType,
  BusinessType,
  BusinessVerificationStatus,
  ConsentStatus,
  ConsentType,
  PreferredLanguage,
  RoleCode,
  UserType,
} from '../src/generated/prisma/client';

describe('Task 6 Identity & Access Control Schema (PostgreSQL integration)', () => {
  let prisma: PrismaService;
  let closeModule: () => Promise<void>;
  const createdUserIds: string[] = [];
  const createdRoleIds: string[] = [];
  const createdPermissionIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    closeModule = () => moduleRef.close();
    await prisma.$connect();
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.consentRecord.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.userRole.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.businessProfile.deleteMany({
        where: { customer: { userId: { in: createdUserIds } } },
      });
      await prisma.customerProfile.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.staffProfile.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (createdRoleIds.length > 0) {
      await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
    }
    if (createdPermissionIds.length > 0) {
      await prisma.permission.deleteMany({ where: { id: { in: createdPermissionIds } } });
    }
    await closeModule();
  });

  it('enforces user identity, single default address per customer, and B2B rules', async () => {
    const suffix = Date.now().toString().slice(-6);
    const adminUser = await prisma.user.create({
      data: {
        cognitoSub: `dev-test-admin-${suffix}`,
        mobileNumber: `+919900${suffix}1`,
        userType: UserType.STAFF,
      },
    });
    createdUserIds.push(adminUser.id);

    const customerUser = await prisma.user.create({
      data: {
        cognitoSub: null,
        mobileNumber: `+919900${suffix}2`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Customer Profile',
            preferredLanguage: PreferredLanguage.MARATHI,
            preferences: { darkMode: false },
          },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(customerUser.id);

    const anotherNullSubUser = await prisma.user.create({
      data: {
        cognitoSub: null,
        mobileNumber: `+919900${suffix}3`,
        userType: UserType.CUSTOMER,
      },
    });
    createdUserIds.push(anotherNullSubUser.id);

    const customerId = customerUser.customerProfile!.id;

    await prisma.customerAddress.create({
      data: {
        customerId,
        addressName: '[DEV-TEST] Home',
        recipientName: '[DEV-TEST] Recipient',
        recipientPhone: `+919900${suffix}2`,
        addressLine1: 'Line 1',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422001',
        isDefault: true,
      },
    });

    await expect(
      prisma.customerAddress.create({
        data: {
          customerId,
          addressName: '[DEV-TEST] Second Default',
          recipientName: '[DEV-TEST] Recipient',
          recipientPhone: `+919900${suffix}2`,
          addressLine1: 'Line 2',
          city: 'Nashik',
          state: 'Maharashtra',
          pinCode: '422002',
          isDefault: true,
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.businessProfile.create({
        data: {
          customerId,
          businessName: '[DEV-TEST] Credit Attempt',
          businessType: BusinessType.SOLE_PROPRIETORSHIP,
          businessAddressLine1: 'Industrial Area',
          city: 'Nashik',
          state: 'Maharashtra',
          pinCode: '422010',
          contactPersonName: '[DEV-TEST] Contact',
          contactPhone: `+919900${suffix}2`,
          requiresAdvancePayment: false,
        },
      }),
    ).rejects.toThrow();

    const business = await prisma.businessProfile.create({
      data: {
        customerId,
        businessName: '[DEV-TEST] Natural Foods Retail',
        businessType: BusinessType.PRIVATE_LIMITED,
        gstin: '27AABCU9603R1ZM',
        businessAddressLine1: 'Plot 12',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422010',
        contactPersonName: '[DEV-TEST] Contact',
        contactPhone: `+919900${suffix}2`,
        verificationStatus: BusinessVerificationStatus.APPROVED,
        verifiedByUserId: adminUser.id,
        documents: {
          create: {
            documentType: BusinessDocumentType.GST_CERTIFICATE,
            storageKey: `dev-test/business/${suffix}/gst.pdf`,
            originalFilename: 'gst.pdf',
            mimeType: 'application/pdf',
            fileSizeBytes: 1024,
          },
        },
      },
      include: { documents: true },
    });

    expect(business.requiresAdvancePayment).toBe(true);
    expect(business.documents).toHaveLength(1);
  });

  it('enforces staff RBAC self-grant restriction and independent consent records', async () => {
    const suffix = (Date.now() + 1).toString().slice(-6);
    const adminUser = await prisma.user.create({
      data: {
        mobileNumber: `+919811${suffix}1`,
        userType: UserType.STAFF,
        staffProfile: {
          create: {
            fullName: '[DEV-TEST] Main Admin',
            employeeRef: `DEV-EMP-${suffix}-1`,
            department: 'Administration',
          },
        },
      },
    });
    createdUserIds.push(adminUser.id);

    const role = await prisma.role.upsert({
      where: { code: RoleCode.PRODUCT_MANAGER },
      update: {},
      create: {
        code: RoleCode.PRODUCT_MANAGER,
        name: 'Product Manager',
      },
    });
    createdRoleIds.push(role.id);

    const permission = await prisma.permission.create({
      data: {
        identifier: `dev-test.catalog.edit.${suffix}`,
        resource: 'catalog',
        action: 'edit',
        isFinancial: false,
      },
    });
    createdPermissionIds.push(permission.id);

    await prisma.rolePermission.create({
      data: {
        roleId: role.id,
        permissionId: permission.id,
      },
    });

    await expect(
      prisma.userRole.create({
        data: {
          userId: adminUser.id,
          roleId: role.id,
          assignedByUserId: adminUser.id,
        },
      }),
    ).rejects.toThrow();

    await prisma.consentRecord.createMany({
      data: [
        {
          userId: adminUser.id,
          consentType: ConsentType.PRIVACY_NOTICE,
          purpose: 'Privacy notice acknowledgement',
          status: ConsentStatus.GRANTED,
          policyVersion: 'v1.0',
          source: 'dev-test',
        },
        {
          userId: adminUser.id,
          consentType: ConsentType.MARKETING_COMMUNICATIONS,
          purpose: 'Promotional updates',
          status: ConsentStatus.WITHDRAWN,
          policyVersion: 'v1.0',
          source: 'dev-test',
        },
      ],
    });

    const consents = await prisma.consentRecord.findMany({ where: { userId: adminUser.id } });
    expect(consents).toHaveLength(2);
  });
});
