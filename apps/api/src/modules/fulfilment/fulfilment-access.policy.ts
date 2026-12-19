import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { GuestOtpVerificationStatus, RoleCode } from '../../generated/prisma/client';
import { FULFILMENT_ERROR_CODES, FulfilmentException } from './fulfilment-errors';

export const FULFILMENT_READ_PERMISSION = 'fulfilment.read';
export const FULFILMENT_MANAGE_PERMISSION = 'fulfilment.manage';
export const FULFILMENT_ASSIGN_PERMISSION = 'fulfilment.assign';
export const FULFILMENT_VERIFY_PERMISSION = 'fulfilment.verify';
export const FULFILMENT_CONFIGURATION_MANAGE_PERMISSION = 'fulfilment.configuration.manage';
export const FULFILMENT_PRICING_MANAGE_PERMISSION = 'fulfilment.pricing.manage';
export const FULFILMENT_AGENTS_MANAGE_PERMISSION = 'fulfilment.agents.manage';

export interface OrderOwnershipRecord {
  id: string;
  customerId: string | null;
  guestOtpVerificationStatus: GuestOtpVerificationStatus;
  guestOtpVerificationRef: string | null;
}

@Injectable()
export class FulfilmentAccessPolicy {
  assertCustomerOrVerifiedGuest(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' | 'GUEST' }> {
    if (actor.kind === 'STAFF') {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        'Staff accounts must use administrative fulfilment endpoints',
      );
    }
  }

  assertActorOwnsOrderOrNotFound(
    actor: Extract<AuthenticatedActor, { kind: 'CUSTOMER' | 'GUEST' }>,
    order: OrderOwnershipRecord | null,
  ): asserts order is OrderOwnershipRecord {
    if (!order) {
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_ORDER_NOT_FOUND,
        'The requested order could not be found',
      );
    }

    if (actor.kind === 'CUSTOMER') {
      if (order.customerId === actor.customerId) {
        return;
      }
      throw new FulfilmentException(
        HttpStatus.NOT_FOUND,
        FULFILMENT_ERROR_CODES.FULFILMENT_ORDER_NOT_FOUND,
        'The requested order could not be found',
      );
    }

    if (
      order.id === actor.orderId &&
      order.customerId === null &&
      order.guestOtpVerificationStatus === GuestOtpVerificationStatus.VERIFIED &&
      order.guestOtpVerificationRef === actor.otpVerificationRef
    ) {
      return;
    }

    throw new FulfilmentException(
      HttpStatus.NOT_FOUND,
      FULFILMENT_ERROR_CODES.FULFILMENT_ORDER_NOT_FOUND,
      'The requested order could not be found',
    );
  }

  assertStaffPermission(
    actor: AuthenticatedActor,
    permission: string,
    deniedMessage: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        deniedMessage,
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        deniedMessage,
      );
    }
  }

  assertMainAdminWithPermission(
    actor: AuthenticatedActor,
    permission: string,
    adminDeniedMessage: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        'Administrative privileges are required',
      );
    }

    if (!actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_MAIN_ADMIN_REQUIRED,
        adminDeniedMessage,
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        `Permission ${permission} is required`,
      );
    }
  }

  assertMainAdminWithAnyPermission(
    actor: AuthenticatedActor,
    permissions: readonly string[],
    adminDeniedMessage: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        'Administrative privileges are required',
      );
    }

    if (!actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_MAIN_ADMIN_REQUIRED,
        adminDeniedMessage,
      );
    }

    if (!permissions.some((p) => actor.permissions.includes(p))) {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        `One of [${permissions.join(', ')}] permissions is required`,
      );
    }
  }

  assertDeliveryStaffActor(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new FulfilmentException(
        HttpStatus.FORBIDDEN,
        FULFILMENT_ERROR_CODES.FULFILMENT_PERMISSION_DENIED,
        'Delivery operations require authenticated delivery staff access',
      );
    }
  }
}
