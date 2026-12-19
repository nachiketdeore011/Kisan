import { RoleCode } from '../../../generated/prisma/client';
import { CATALOGUE_PERMISSIONS, CatalogueAccessPolicy } from '../catalogue-access.policy';

describe('CatalogueAccessPolicy', () => {
  const policy = new CatalogueAccessPolicy();

  it('denies non-staff actors', () => {
    expect(() =>
      policy.assertStaffPermission(
        { kind: 'CUSTOMER', userId: 'u1', customerId: 'c1' },
        CATALOGUE_PERMISSIONS.READ,
      ),
    ).toThrow(/Staff authorization is required/);
  });

  it('requires MAIN_ADMIN role for approval operations', () => {
    expect(() =>
      policy.assertStaffPermission(
        {
          kind: 'STAFF',
          userId: 'u1',
          staffId: 's1',
          roles: [RoleCode.PRODUCT_MANAGER],
          permissions: [CATALOGUE_PERMISSIONS.APPROVE],
        },
        CATALOGUE_PERMISSIONS.APPROVE,
        true,
      ),
    ).toThrow(/Only the main administrator/);
  });

  it('requires explicit permission even for MAIN_ADMIN', () => {
    expect(() =>
      policy.assertStaffPermission(
        {
          kind: 'STAFF',
          userId: 'u1',
          staffId: 's1',
          roles: [RoleCode.MAIN_ADMIN],
          permissions: [],
        },
        CATALOGUE_PERMISSIONS.PRICING_APPROVE,
        true,
      ),
    ).toThrow(/Missing required permission/);
  });

  it('allows MAIN_ADMIN with explicit permission', () => {
    const actor = {
      kind: 'STAFF' as const,
      userId: 'u1',
      staffId: 's1',
      roles: [RoleCode.MAIN_ADMIN],
      permissions: [CATALOGUE_PERMISSIONS.PRICING_APPROVE],
    };
    expect(policy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.PRICING_APPROVE, true)).toBe(
      actor,
    );
  });
});
