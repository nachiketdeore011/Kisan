import { UserType } from '../../generated/prisma/client';
import {
  bootstrapMainAdmin,
  MAIN_ADMIN_PERMISSIONS,
  validateBootstrapEnv,
  type BootstrapPrismaLike,
} from '../bootstrap-main-admin.logic';

function createMockPrisma(options: {
  existingUser?: {
    id: string;
    userType: UserType;
    staffProfile: { id: string; employeeRef: string } | null;
  } | null;
  existingAdmins?: Array<{ userId: string; user: { id: string; email: string | null } }>;
}): { prisma: BootstrapPrismaLike; createdUsers: unknown[] } {
  const createdUsers: unknown[] = [];
  const prisma: BootstrapPrismaLike = {
    role: { upsert: jest.fn().mockResolvedValue({ id: 'role-main-admin' }) },
    permission: {
      upsert: jest.fn().mockImplementation(async ({ where }) => ({ id: `perm-${where.identifier}` })),
    },
    rolePermission: { upsert: jest.fn().mockResolvedValue({}) },
    userRole: {
      findMany: jest.fn().mockResolvedValue(options.existingAdmins ?? []),
      upsert: jest.fn().mockResolvedValue({}),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue(options.existingUser ?? null),
      create: jest.fn().mockImplementation(async ({ data }) => {
        createdUsers.push(data);
        return { id: 'new-admin-id' };
      }),
    },
    staffProfile: { update: jest.fn().mockResolvedValue({}) },
  };
  return { prisma, createdUsers };
}

describe('bootstrap-main-admin', () => {
  it('validates required env vars and enforces strong password length', () => {
    expect(() => validateBootstrapEnv({})).toThrow(/BOOTSTRAP_ADMIN_EMAIL/);
    expect(() =>
      validateBootstrapEnv({
        BOOTSTRAP_ADMIN_EMAIL: 'admin@example.com',
        BOOTSTRAP_ADMIN_MOBILE: '9876543210',
        BOOTSTRAP_ADMIN_EMPLOYEE_REF: 'EMP-001',
        BOOTSTRAP_ADMIN_PASSWORD: 'short',
      }),
    ).toThrow(/at least 12 characters/);

    const valid = validateBootstrapEnv({
      BOOTSTRAP_ADMIN_EMAIL: 'Admin@Example.com',
      BOOTSTRAP_ADMIN_MOBILE: '9876543210',
      BOOTSTRAP_ADMIN_EMPLOYEE_REF: 'EMP-001',
      BOOTSTRAP_ADMIN_PASSWORD: 'StrongLocalPassword!2026',
    });
    expect(valid.email).toBe('admin@example.com');
    expect(valid.mobileNumber).toBe('+919876543210');
  });

  it('creates the first MAIN_ADMIN with scrypt password hash and all permissions', async () => {
    const { prisma, createdUsers } = createMockPrisma({});
    const result = await bootstrapMainAdmin(prisma, {
      email: 'admin@example.com',
      mobileNumber: '+919876543210',
      password: 'StrongLocalPassword!2026',
      fullName: 'Main Admin',
      employeeRef: 'EMP-001',
    });

    expect(result.action).toBe('CREATED');
    expect(result.permissionCount).toBe(MAIN_ADMIN_PERMISSIONS.length);
    expect(createdUsers).toHaveLength(1);
    const created = createdUsers[0] as {
      staffProfile: { create: { passwordHash: string } };
    };
    expect(created.staffProfile.create.passwordHash.startsWith('scrypt$')).toBe(true);
  });

  it('is idempotent when re-run for the same existing MAIN_ADMIN email', async () => {
    const { prisma, createdUsers } = createMockPrisma({
      existingUser: {
        id: 'existing-id',
        userType: UserType.STAFF,
        staffProfile: { id: 'sp-1', employeeRef: 'EMP-001' },
      },
    });
    const result = await bootstrapMainAdmin(prisma, {
      email: 'admin@example.com',
      mobileNumber: '+919876543210',
      password: 'StrongLocalPassword!2026',
      fullName: 'Main Admin',
      employeeRef: 'EMP-001',
    });

    expect(result.action).toBe('ALREADY_EXISTS_SYNCED');
    expect(createdUsers).toHaveLength(0);
  });

  it('refuses to silently create a second MAIN_ADMIN unless explicitly allowed', async () => {
    const { prisma } = createMockPrisma({
      existingAdmins: [{ userId: 'u-1', user: { id: 'u-1', email: 'first@example.com' } }],
    });
    await expect(
      bootstrapMainAdmin(prisma, {
        email: 'second@example.com',
        mobileNumber: '+919876543211',
        password: 'StrongLocalPassword!2026',
        fullName: 'Second Admin',
        employeeRef: 'EMP-002',
      }),
    ).rejects.toThrow(/Refusing to silently create a second privileged account/);
  });
});
