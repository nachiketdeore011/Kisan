import { SetMetadata } from '@nestjs/common';
import type { RoleCode } from '../../generated/prisma/client';
import type { AuthenticatedActor } from '../auth/actor-context';

export const ALLOWED_ACTOR_KINDS_KEY = 'allowed_actor_kinds';
export const REQUIRED_STAFF_ROLES_KEY = 'required_staff_roles';
export const REQUIRED_PERMISSIONS_KEY = 'required_permissions';

export const AllowActorKinds = (...kinds: Array<AuthenticatedActor['kind']>) =>
  SetMetadata(ALLOWED_ACTOR_KINDS_KEY, kinds);

export const RequireStaffRoles = (...roles: RoleCode[]) =>
  SetMetadata(REQUIRED_STAFF_ROLES_KEY, roles);

export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);
