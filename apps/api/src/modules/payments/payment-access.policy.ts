import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { GuestOtpVerificationStatus, RoleCode } from '../../generated/prisma/client';

export interface OrderOwnershipRecord {
  id: string;
  customerId: string | null;
  guestOtpVerificationStatus: GuestOtpVerificationStatus;
  guestOtpVerificationRef: string | null;
}

export interface PaymentOwnershipRecord {
  id: string;
  orderId: string;
  customerId: string | null;
  order: OrderOwnershipRecord;
}

export const PRIVILEGED_PAYMENT_READ_PERMISSION = 'payments.read';

@Injectable()
export class PaymentAccessPolicy {
  assertCanInitiateForOrder(actor: AuthenticatedActor, order: OrderOwnershipRecord): void {
    if (actor.kind === 'CUSTOMER') {
      if (order.customerId === actor.customerId) {
        return;
      }
      throw new AppException(
        'You do not have permission to initiate payment for this order.',
        HttpStatus.FORBIDDEN,
        'PAYMENT_ACCESS_DENIED',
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
      throw new AppException(
        'Verified guest credentials do not match this order.',
        HttpStatus.FORBIDDEN,
        'PAYMENT_ACCESS_DENIED',
      );
    }

    throw new AppException(
      'Staff accounts cannot initiate customer payments.',
      HttpStatus.FORBIDDEN,
      'PAYMENT_ACCESS_DENIED',
    );
  }

  assertCanReadPaymentStatus(actor: AuthenticatedActor, payment: PaymentOwnershipRecord): void {
    if (actor.kind === 'CUSTOMER') {
      if (
        payment.customerId === actor.customerId &&
        payment.order.customerId === actor.customerId
      ) {
        return;
      }
      throw new AppException(
        'You do not have permission to view this payment.',
        HttpStatus.FORBIDDEN,
        'PAYMENT_ACCESS_DENIED',
      );
    }

    if (actor.kind === 'GUEST') {
      if (
        payment.customerId === null &&
        payment.order.customerId === null &&
        payment.orderId === actor.orderId &&
        payment.order.guestOtpVerificationStatus === GuestOtpVerificationStatus.VERIFIED &&
        payment.order.guestOtpVerificationRef === actor.otpVerificationRef
      ) {
        return;
      }
      throw new AppException(
        'Verified guest credentials do not match this payment.',
        HttpStatus.FORBIDDEN,
        'PAYMENT_ACCESS_DENIED',
      );
    }

    this.assertPrivilegedFinancialAccess(actor);
  }

  assertCanRetryPayment(actor: AuthenticatedActor, payment: PaymentOwnershipRecord): void {
    if (actor.kind === 'STAFF') {
      throw new AppException(
        'Staff accounts cannot create customer payment attempts.',
        HttpStatus.FORBIDDEN,
        'PAYMENT_ACCESS_DENIED',
      );
    }

    this.assertCanReadPaymentStatus(actor, payment);
  }

  assertPrivilegedFinancialAccess(actor: AuthenticatedActor): void {
    if (actor.kind !== 'STAFF') {
      throw new AppException(
        'Privileged financial access requires administrator authorization.',
        HttpStatus.FORBIDDEN,
        'PAYMENT_PRIVILEGED_ACCESS_DENIED',
      );
    }

    const isMainAdmin = actor.roles.includes(RoleCode.MAIN_ADMIN);
    const hasExplicitPermission = actor.permissions.includes(PRIVILEGED_PAYMENT_READ_PERMISSION);

    if (!isMainAdmin && !hasExplicitPermission) {
      throw new AppException(
        'Staff account lacks financial payment read privilege.',
        HttpStatus.FORBIDDEN,
        'PAYMENT_PRIVILEGED_ACCESS_DENIED',
      );
    }
  }
}
