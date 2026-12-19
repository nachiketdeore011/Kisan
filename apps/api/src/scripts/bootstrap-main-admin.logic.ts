import {
  AccountStatus,
  RoleCode,
  StaffStatus,
  UserType,
} from '../generated/prisma/client';
import { hashPassword, normalizeIndianMobile } from '../modules/auth/auth-crypto.util';

export const MAIN_ADMIN_PERMISSIONS: ReadonlyArray<{ identifier: string; isFinancial: boolean }> = [
  { identifier: 'catalogue.read', isFinancial: false },
  { identifier: 'catalogue.manage', isFinancial: false },
  { identifier: 'catalogue.approve', isFinancial: false },
  { identifier: 'catalogue.publish', isFinancial: false },
  { identifier: 'catalogue.pricing.approve', isFinancial: true },
  { identifier: 'inventory.read', isFinancial: false },
  { identifier: 'inventory.receive', isFinancial: false },
  { identifier: 'inventory.inspect', isFinancial: false },
  { identifier: 'inventory.adjust', isFinancial: false },
  { identifier: 'inventory.transfer', isFinancial: false },
  { identifier: 'inventory.manage', isFinancial: false },
  { identifier: 'inventory.alerts.read', isFinancial: false },
  { identifier: 'orders.read', isFinancial: false },
  { identifier: 'orders.manage', isFinancial: false },
  { identifier: 'payments.read', isFinancial: true },
  { identifier: 'refunds.read', isFinancial: true },
  { identifier: 'refunds.create', isFinancial: true },
  { identifier: 'refunds.approve', isFinancial: true },
  { identifier: 'invoices.read', isFinancial: true },
  { identifier: 'invoices.configure', isFinancial: true },
  { identifier: 'credit-notes.read', isFinancial: true },
  { identifier: 'credit-notes.create', isFinancial: true },
  { identifier: 'credit-notes.approve', isFinancial: true },
  { identifier: 'credit-notes.issue', isFinancial: true },
  { identifier: 'notifications.read', isFinancial: false },
  { identifier: 'notifications.retry', isFinancial: false },
  { identifier: 'notifications.templates.read', isFinancial: false },
  { identifier: 'notifications.templates.manage', isFinancial: false },
  { identifier: 'support.tickets.read', isFinancial: false },
  { identifier: 'support.tickets.assign', isFinancial: false },
  { identifier: 'support.tickets.manage', isFinancial: false },
  { identifier: 'support.tickets.reply', isFinancial: false },
  { identifier: 'support.tickets.internal-notes', isFinancial: false },
  { identifier: 'support.tickets.sla.read', isFinancial: false },
  { identifier: 'business.applications.read', isFinancial: false },
  { identifier: 'business.applications.review', isFinancial: false },
  { identifier: 'business.pricing.approve', isFinancial: true },
  { identifier: 'promotions.read', isFinancial: false },
  { identifier: 'promotions.manage', isFinancial: false },
  { identifier: 'promotions.approve', isFinancial: true },
  { identifier: 'promotions.pause', isFinancial: false },
  { identifier: 'promotions.analytics.read', isFinancial: false },
  { identifier: 'promotions.usage.read', isFinancial: false },
  { identifier: 'reviews.moderate', isFinancial: false },
  { identifier: 'content.read', isFinancial: false },
  { identifier: 'content.manage', isFinancial: false },
  { identifier: 'content.approve', isFinancial: false },
  { identifier: 'content.publish', isFinancial: false },
  { identifier: 'content.media.manage', isFinancial: false },
  { identifier: 'analytics.read', isFinancial: false },
  { identifier: 'analytics.sales.read', isFinancial: true },
  { identifier: 'analytics.customers.read', isFinancial: false },
  { identifier: 'analytics.inventory.read', isFinancial: false },
  { identifier: 'analytics.export', isFinancial: true },
  { identifier: 'ai.assistant.manage', isFinancial: false },
  { identifier: 'ai.assistant.analytics.read', isFinancial: false },
  { identifier: 'ai.recommendations.manage', isFinancial: false },
  { identifier: 'ai.forecasting.read', isFinancial: false },
  { identifier: 'ai.forecasting.manage', isFinancial: false },
  { identifier: 'ai.models.approve', isFinancial: false },
  { identifier: 'localization.read', isFinancial: false },
  { identifier: 'localization.manage', isFinancial: false },
  { identifier: 'localization.approve', isFinancial: false },
];

export interface BootstrapAdminInput {
  email: string;
  mobileNumber: string;
  password: string;
  fullName: string;
  employeeRef: string;
  allowAdditional?: boolean;
}

export function validateBootstrapEnv(env: Record<string, string | undefined>): BootstrapAdminInput {
  const email = env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const rawMobile = env.BOOTSTRAP_ADMIN_MOBILE?.trim() ?? '';
  const password = env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
  const fullName = env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Main Administrator';
  const employeeRef = env.BOOTSTRAP_ADMIN_EMPLOYEE_REF?.trim() ?? '';
  const allowAdditional = env.BOOTSTRAP_ALLOW_ADDITIONAL_ADMIN === 'true';

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('BOOTSTRAP_ADMIN_EMAIL must be a valid email address.');
  }
  const mobileNumber = normalizeIndianMobile(rawMobile);
  if (!mobileNumber) {
    throw new Error('BOOTSTRAP_ADMIN_MOBILE must be a valid mobile number (e.g. +919876543210).');
  }
  if (!employeeRef || employeeRef.length < 3) {
    throw new Error('BOOTSTRAP_ADMIN_EMPLOYEE_REF must be at least 3 characters (e.g. EMP-001).');
  }
  if (password.length < 12) {
    throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters long.');
  }

  return {
    email,
    mobileNumber,
    password,
    fullName,
    employeeRef,
    allowAdditional,
  };
}

export interface BootstrapPrismaLike {
  role: {
    upsert: (args: {
      where: { code: RoleCode };
      update: Record<string, never>;
      create: { code: RoleCode; name: string; description: string; isSystem: boolean };
    }) => Promise<{ id: string }>;
  };
  permission: {
    upsert: (args: {
      where: { identifier: string };
      update: Record<string, never>;
      create: {
        identifier: string;
        resource: string;
        action: string;
        isFinancial: boolean;
        isAdminOnly: boolean;
      };
    }) => Promise<{ id: string }>;
  };
  rolePermission: {
    upsert: (args: {
      where: { roleId_permissionId: { roleId: string; permissionId: string } };
      update: Record<string, never>;
      create: { roleId: string; permissionId: string };
    }) => Promise<unknown>;
  };
  userRole: {
    findMany: (args: {
      where: { roleId: string; revokedAt: null };
      include: { user: { select: { id: true; email: true } } };
    }) => Promise<Array<{ userId: string; user: { id: string; email: string | null } }>>;
    upsert: (args: {
      where: { userId_roleId: { userId: string; roleId: string } };
      update: { revokedAt: null };
      create: { userId: string; roleId: string };
    }) => Promise<unknown>;
  };
  user: {
    findUnique: (args: {
      where: { email: string };
      include: { staffProfile: true };
    }) => Promise<{ id: string; userType: UserType; staffProfile: { id: string; employeeRef: string } | null } | null>;
    create: (args: {
      data: {
        email: string;
        mobileNumber: string;
        accountStatus: AccountStatus;
        userType: UserType;
        staffProfile: {
          create: {
            fullName: string;
            employeeRef: string;
            department: string;
            staffStatus: StaffStatus;
            passwordHash: string;
            passwordUpdatedAt: Date;
          };
        };
      };
    }) => Promise<{ id: string }>;
  };
  staffProfile: {
    update: (args: {
      where: { id: string };
      data: { passwordHash: string; passwordUpdatedAt: Date; failedLoginAttempts: number; lockedUntil: null };
    }) => Promise<unknown>;
  };
}

export interface BootstrapAdminResult {
  action: 'CREATED' | 'ALREADY_EXISTS_SYNCED';
  userId: string;
  email: string;
  employeeRef: string;
  permissionCount: number;
}

export async function bootstrapMainAdmin(
  prisma: BootstrapPrismaLike,
  input: BootstrapAdminInput,
): Promise<BootstrapAdminResult> {
  const role = await prisma.role.upsert({
    where: { code: RoleCode.MAIN_ADMIN },
    update: {},
    create: {
      code: RoleCode.MAIN_ADMIN,
      name: 'Main Administrator',
      description: 'Primary privileged company administrator',
      isSystem: true,
    },
  });

  for (const permDef of MAIN_ADMIN_PERMISSIONS) {
    const [resource, ...rest] = permDef.identifier.split('.');
    const action = rest.join('.') || 'manage';
    const perm = await prisma.permission.upsert({
      where: { identifier: permDef.identifier },
      update: {},
      create: {
        identifier: permDef.identifier,
        resource: resource ?? permDef.identifier,
        action,
        isFinancial: permDef.isFinancial,
        isAdminOnly: permDef.isFinancial,
      },
    });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
      update: {},
      create: { roleId: role.id, permissionId: perm.id },
    });
  }

  const existingUser = await prisma.user.findUnique({
    where: { email: input.email },
    include: { staffProfile: true },
  });

  if (existingUser) {
    if (existingUser.userType !== UserType.STAFF || !existingUser.staffProfile) {
      throw new Error('Existing user with BOOTSTRAP_ADMIN_EMAIL is not a staff account.');
    }
    await prisma.userRole.upsert({
      where: { userId_roleId: { userId: existingUser.id, roleId: role.id } },
      update: { revokedAt: null },
      create: { userId: existingUser.id, roleId: role.id },
    });
    return {
      action: 'ALREADY_EXISTS_SYNCED',
      userId: existingUser.id,
      email: input.email,
      employeeRef: existingUser.staffProfile.employeeRef,
      permissionCount: MAIN_ADMIN_PERMISSIONS.length,
    };
  }

  const activeMainAdmins = await prisma.userRole.findMany({
    where: { roleId: role.id, revokedAt: null },
    include: { user: { select: { id: true, email: true } } },
  });

  if (activeMainAdmins.length > 0 && !input.allowAdditional) {
    throw new Error(
      'An active MAIN_ADMIN account already exists. Refusing to silently create a second privileged account. Set BOOTSTRAP_ALLOW_ADDITIONAL_ADMIN=true only during an explicit recovery procedure.',
    );
  }

  const passwordHash = await hashPassword(input.password);
  const created = await prisma.user.create({
    data: {
      email: input.email,
      mobileNumber: input.mobileNumber,
      accountStatus: AccountStatus.ACTIVE,
      userType: UserType.STAFF,
      staffProfile: {
        create: {
          fullName: input.fullName,
          employeeRef: input.employeeRef,
          department: 'Administration',
          staffStatus: StaffStatus.ACTIVE,
          passwordHash,
          passwordUpdatedAt: new Date(),
        },
      },
    },
  });

  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: created.id, roleId: role.id } },
    update: { revokedAt: null },
    create: { userId: created.id, roleId: role.id },
  });

  return {
    action: 'CREATED',
    userId: created.id,
    email: input.email,
    employeeRef: input.employeeRef,
    permissionCount: MAIN_ADMIN_PERMISSIONS.length,
  };
}
