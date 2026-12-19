import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { RoleCode } from '../../generated/prisma/client';
import { CATALOGUE_ERROR_CODES } from './catalogue-errors';

export const CATALOGUE_PERMISSIONS = {
  READ: 'catalogue.read',
  MANAGE: 'catalogue.manage',
  APPROVE: 'catalogue.approve',
  PUBLISH: 'catalogue.publish',
  PRICING_APPROVE: 'catalogue.pricing.approve',
} as const;

@Injectable()
export class CatalogueAccessPolicy {
  assertStaffPermission(
    actor: AuthenticatedActor,
    permission: string,
    requireMainAdmin = false,
  ): Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new AppException(
        'Staff authorization is required for catalogue management',
        HttpStatus.FORBIDDEN,
        CATALOGUE_ERROR_CODES.CATALOGUE_PERMISSION_DENIED,
      );
    }

    if (requireMainAdmin && !actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new AppException(
        'Only the main administrator can perform this catalogue action',
        HttpStatus.FORBIDDEN,
        CATALOGUE_ERROR_CODES.CATALOGUE_MAIN_ADMIN_REQUIRED,
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new AppException(
        `Missing required permission: ${permission}`,
        HttpStatus.FORBIDDEN,
        CATALOGUE_ERROR_CODES.CATALOGUE_PERMISSION_DENIED,
      );
    }

    return actor;
  }
}
