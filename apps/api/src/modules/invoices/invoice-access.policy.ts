import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { GuestOtpVerificationStatus, RoleCode } from '../../generated/prisma/client';
import { INVOICE_ERROR_CODES, InvoiceException } from './invoice-errors';

export const INVOICE_GENERATE_PERMISSION = 'invoices.generate';
export const INVOICE_READ_PERMISSION = 'invoices.read';
export const INVOICE_CONFIGURE_PERMISSION = 'invoices.configure';

export interface CustomerOrderInvoiceOwnership {
  id: string;
  customerId: string | null;
  guestOtpVerificationStatus: GuestOtpVerificationStatus;
  guestOtpVerificationRef: string | null;
}

@Injectable()
export class InvoiceAccessPolicy {
  assertMainAdminForGenerate(actor: AuthenticatedActor): void {
    if (actor.kind !== 'STAFF') {
      throw new InvoiceException(
        HttpStatus.FORBIDDEN,
        INVOICE_ERROR_CODES.INVOICE_PERMISSION_DENIED,
        'Staff permission invoices.generate is required',
      );
    }

    const isMainAdmin = actor.roles.includes(RoleCode.MAIN_ADMIN);
    if (!isMainAdmin && !actor.permissions.includes(INVOICE_GENERATE_PERMISSION)) {
      throw new InvoiceException(
        HttpStatus.FORBIDDEN,
        INVOICE_ERROR_CODES.INVOICE_PERMISSION_DENIED,
        'Staff permission invoices.generate is required',
      );
    }

    if (!isMainAdmin) {
      throw new InvoiceException(
        HttpStatus.FORBIDDEN,
        INVOICE_ERROR_CODES.INVOICE_MAIN_ADMIN_REQUIRED,
        'Only MAIN_ADMIN may perform this invoice action',
      );
    }
  }

  assertMainAdminForTaxConfiguration(actor: AuthenticatedActor): void {
    if (actor.kind !== 'STAFF') {
      throw new InvoiceException(
        HttpStatus.FORBIDDEN,
        INVOICE_ERROR_CODES.INVOICE_PERMISSION_DENIED,
        'Staff privileges are required',
      );
    }

    const isMainAdmin = actor.roles.includes(RoleCode.MAIN_ADMIN);
    if (!isMainAdmin) {
      throw new InvoiceException(
        HttpStatus.FORBIDDEN,
        INVOICE_ERROR_CODES.INVOICE_MAIN_ADMIN_REQUIRED,
        'Only MAIN_ADMIN may configure or approve company tax information',
      );
    }
  }

  assertCanReadAdminInvoices(actor: AuthenticatedActor): void {
    if (actor.kind !== 'STAFF') {
      throw new InvoiceException(
        HttpStatus.FORBIDDEN,
        INVOICE_ERROR_CODES.INVOICE_PERMISSION_DENIED,
        'Staff permission invoices.read is required',
      );
    }

    const isMainAdmin = actor.roles.includes(RoleCode.MAIN_ADMIN);
    if (!isMainAdmin && !actor.permissions.includes(INVOICE_READ_PERMISSION)) {
      throw new InvoiceException(
        HttpStatus.FORBIDDEN,
        INVOICE_ERROR_CODES.INVOICE_PERMISSION_DENIED,
        'Staff permission invoices.read is required',
      );
    }
  }

  assertCustomerOwnsOrderOrNotFound(
    actor: AuthenticatedActor,
    order: CustomerOrderInvoiceOwnership | null,
  ): asserts order is CustomerOrderInvoiceOwnership {
    if (!order) {
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_FOUND,
        'Order was not found',
      );
    }

    if (actor.kind === 'CUSTOMER') {
      if (order.customerId === actor.customerId) {
        return;
      }
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_FOUND,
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
      throw new InvoiceException(
        HttpStatus.NOT_FOUND,
        INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_FOUND,
        'Order was not found',
      );
    }

    throw new InvoiceException(
      HttpStatus.NOT_FOUND,
      INVOICE_ERROR_CODES.INVOICE_ORDER_NOT_FOUND,
      'Order was not found',
    );
  }
}
