import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../../common/auth/actor-context';
import { GuestOtpVerificationStatus, RoleCode } from '../../../generated/prisma/client';
import { REFUND_ERROR_CODES, RefundException } from './refund-errors';

export const REFUND_CREATE_PERMISSION = 'refunds.create';
export const REFUND_APPROVE_PERMISSION = 'refunds.approve';
export const REFUND_READ_PERMISSION = 'refunds.read';

export interface CustomerOrderOwnership {
  id: string;
  customerId: string | null;
  guestOtpVerificationStatus: GuestOtpVerificationStatus;
  guestOtpVerificationRef: string | null;
}

@Injectable()
export class RefundAccessPolicy {
  assertCanCreateRefund(actor: AuthenticatedActor): void {
    if (actor.kind !== 'STAFF') {
      throw new RefundException(
        HttpStatus.FORBIDDEN,
        REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED,
        'Staff permission refunds.create is required',
      );
    }

    const isMainAdmin = actor.roles.includes(RoleCode.MAIN_ADMIN);
    if (!isMainAdmin && !actor.permissions.includes(REFUND_CREATE_PERMISSION)) {
      throw new RefundException(
        HttpStatus.FORBIDDEN,
        REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED,
        'Staff permission refunds.create is required',
      );
    }
  }

  assertHasApprovePermission(actor: AuthenticatedActor): boolean {
    if (actor.kind !== 'STAFF') {
      throw new RefundException(
        HttpStatus.FORBIDDEN,
        REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED,
        'Staff permission refunds.approve is required',
      );
    }

    const isMainAdmin = actor.roles.includes(RoleCode.MAIN_ADMIN);
    if (!isMainAdmin && !actor.permissions.includes(REFUND_APPROVE_PERMISSION)) {
      throw new RefundException(
        HttpStatus.FORBIDDEN,
        REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED,
        'Staff permission refunds.approve is required',
      );
    }

    return isMainAdmin;
  }

  assertCanApproveOrRejectRefund(actor: AuthenticatedActor, createdByUserId?: string): void {
    const isMainAdmin = this.assertHasApprovePermission(actor);

    if (!isMainAdmin) {
      if (createdByUserId && actor.kind === 'STAFF' && createdByUserId === actor.userId) {
        throw new RefundException(
          HttpStatus.FORBIDDEN,
          REFUND_ERROR_CODES.REFUND_SELF_APPROVAL_NOT_ALLOWED,
          'Self-approval of a refund request is not permitted without MAIN_ADMIN',
        );
      }

      throw new RefundException(
        HttpStatus.FORBIDDEN,
        REFUND_ERROR_CODES.REFUND_MAIN_ADMIN_REQUIRED,
        'MAIN_ADMIN role is required to approve or reject refunds',
      );
    }
  }

  assertCanReadAdminRefunds(actor: AuthenticatedActor): void {
    if (actor.kind !== 'STAFF') {
      throw new RefundException(
        HttpStatus.FORBIDDEN,
        REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED,
        'Staff permission refunds.read is required',
      );
    }

    const isMainAdmin = actor.roles.includes(RoleCode.MAIN_ADMIN);
    if (!isMainAdmin && !actor.permissions.includes(REFUND_READ_PERMISSION)) {
      throw new RefundException(
        HttpStatus.FORBIDDEN,
        REFUND_ERROR_CODES.REFUND_PERMISSION_DENIED,
        'Staff permission refunds.read is required',
      );
    }
  }

  assertCustomerOwnsOrderOrNotFound(
    actor: AuthenticatedActor,
    order: CustomerOrderOwnership | null,
  ): asserts order is CustomerOrderOwnership {
    if (!order) {
      throw new RefundException(
        HttpStatus.NOT_FOUND,
        REFUND_ERROR_CODES.REFUND_ORDER_NOT_FOUND,
        'Order was not found',
      );
    }

    if (actor.kind === 'CUSTOMER') {
      if (order.customerId === actor.customerId) {
        return;
      }
      throw new RefundException(
        HttpStatus.NOT_FOUND,
        REFUND_ERROR_CODES.REFUND_ORDER_NOT_FOUND,
        'Order was not found',
      );
    }

    if (actor.kind === 'GUEST') {
      if (
        order.customerId === null &&
        order.id === actor.orderId &&
        order.guestOtpVerificationStatus === GuestOtpVerificationStatus.VERIFIED &&
        order.guestOtpVerificationRef === actor.otpVerificationRef
      ) {
        return;
      }
      throw new RefundException(
        HttpStatus.NOT_FOUND,
        REFUND_ERROR_CODES.REFUND_ORDER_NOT_FOUND,
        'Order was not found',
      );
    }

    throw new RefundException(
      HttpStatus.NOT_FOUND,
      REFUND_ERROR_CODES.REFUND_ORDER_NOT_FOUND,
      'Order was not found',
    );
  }
}
