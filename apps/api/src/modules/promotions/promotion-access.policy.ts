import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { RoleCode } from '../../generated/prisma/client';
import { PROMOTION_ERROR_CODES, PromotionException } from './promotion-errors';

export const PROMOTIONS_READ_PERMISSION = 'promotions.read';
export const PROMOTIONS_MANAGE_PERMISSION = 'promotions.manage';
export const PROMOTIONS_APPROVE_PERMISSION = 'promotions.approve';
export const PROMOTIONS_PAUSE_PERMISSION = 'promotions.pause';
export const PROMOTIONS_ANALYTICS_READ_PERMISSION = 'promotions.analytics.read';
export const PROMOTIONS_USAGE_READ_PERMISSION = 'promotions.usage.read';

@Injectable()
export class PromotionAccessPolicy {
  assertCustomerActor(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' }> {
    if (actor.kind !== 'CUSTOMER') {
      throw new PromotionException(
        HttpStatus.FORBIDDEN,
        PROMOTION_ERROR_CODES.PROMOTION_PERMISSION_DENIED,
        'This endpoint is available only to authenticated customer accounts',
      );
    }
  }

  assertStaffPermission(
    actor: AuthenticatedActor,
    permission: string,
    deniedMessage = 'You do not have permission to perform this promotion operation',
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new PromotionException(
        HttpStatus.FORBIDDEN,
        PROMOTION_ERROR_CODES.PROMOTION_PERMISSION_DENIED,
        'Staff privileges are required for promotion administration',
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new PromotionException(
        HttpStatus.FORBIDDEN,
        PROMOTION_ERROR_CODES.PROMOTION_PERMISSION_DENIED,
        deniedMessage,
      );
    }
  }

  assertMainAdminWithPermission(
    actor: AuthenticatedActor,
    permission: string,
    mainAdminMessage = 'Only MAIN_ADMIN may perform this promotion approval action',
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new PromotionException(
        HttpStatus.FORBIDDEN,
        PROMOTION_ERROR_CODES.PROMOTION_PERMISSION_DENIED,
        'Staff privileges are required for this promotion operation',
      );
    }

    if (!actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new PromotionException(
        HttpStatus.FORBIDDEN,
        PROMOTION_ERROR_CODES.PROMOTION_MAIN_ADMIN_REQUIRED,
        mainAdminMessage,
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new PromotionException(
        HttpStatus.FORBIDDEN,
        PROMOTION_ERROR_CODES.PROMOTION_PERMISSION_DENIED,
        `Missing required permission ${permission}`,
      );
    }
  }
}
