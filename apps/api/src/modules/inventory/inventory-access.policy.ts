import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { INVENTORY_ERROR_CODES } from './inventory-errors';

export const INVENTORY_PERMISSIONS = {
  READ: 'inventory.read',
  RECEIVE: 'inventory.receive',
  INSPECT: 'inventory.inspect',
  ADJUST: 'inventory.adjust',
  TRANSFER: 'inventory.transfer',
  MANAGE: 'inventory.manage',
  ALERTS_READ: 'inventory.alerts.read',
} as const;

@Injectable()
export class InventoryAccessPolicy {
  assertStaffPermission(
    actor: AuthenticatedActor,
    permission: string,
  ): Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new AppException(
        'Staff authorization is required for inventory operations',
        HttpStatus.FORBIDDEN,
        INVENTORY_ERROR_CODES.INVENTORY_PERMISSION_DENIED,
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new AppException(
        `Missing required permission: ${permission}`,
        HttpStatus.FORBIDDEN,
        INVENTORY_ERROR_CODES.INVENTORY_PERMISSION_DENIED,
      );
    }

    return actor;
  }
}
