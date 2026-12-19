import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { GuestOtpVerificationStatus, RoleCode } from '../../generated/prisma/client';
import { CREDIT_NOTE_ERROR_CODES, CreditNoteException } from './credit-note-errors';

export const CREDIT_NOTE_CREATE_PERMISSION = 'credit-notes.create';
export const CREDIT_NOTE_READ_PERMISSION = 'credit-notes.read';
export const CREDIT_NOTE_APPROVE_PERMISSION = 'credit-notes.approve';
export const CREDIT_NOTE_ISSUE_PERMISSION = 'credit-notes.issue';

export interface CustomerOrderCreditNoteOwnership {
  id: string;
  customerId: string | null;
  guestOtpVerificationStatus: GuestOtpVerificationStatus;
  guestOtpVerificationRef: string | null;
}

@Injectable()
export class CreditNoteAccessPolicy {
  assertCanPrepareCreditNote(actor: AuthenticatedActor): void {
    if (actor.kind === 'CUSTOMER') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Customers cannot prepare administrative credit notes',
      );
    }
    if (actor.kind === 'GUEST') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Guest accounts cannot access administrative credit note operations',
      );
    }
    if (!actor.permissions.includes(CREDIT_NOTE_CREATE_PERMISSION)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'You do not have permission to prepare credit notes',
      );
    }
  }

  assertCanApproveCreditNote(actor: AuthenticatedActor): void {
    if (actor.kind === 'CUSTOMER') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Customers cannot approve credit notes',
      );
    }
    if (actor.kind === 'GUEST') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Guest accounts cannot access administrative credit note operations',
      );
    }
    if (!actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_MAIN_ADMIN_REQUIRED,
        'Only the main administrator can approve credit notes',
      );
    }
    if (!actor.permissions.includes(CREDIT_NOTE_APPROVE_PERMISSION)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'The required credit note approval permission is not assigned',
      );
    }
  }

  assertCanRejectCreditNote(actor: AuthenticatedActor): void {
    if (actor.kind === 'CUSTOMER') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Customers cannot reject administrative credit note requests',
      );
    }
    if (actor.kind === 'GUEST') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Guest accounts cannot access administrative credit note operations',
      );
    }
    if (!actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_MAIN_ADMIN_REQUIRED,
        'Only the main administrator can reject credit notes',
      );
    }
    if (!actor.permissions.includes(CREDIT_NOTE_APPROVE_PERMISSION)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'You do not have permission to reject credit notes',
      );
    }
  }

  assertCanIssueCreditNote(actor: AuthenticatedActor): void {
    if (actor.kind === 'CUSTOMER') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Customers cannot issue credit notes',
      );
    }
    if (actor.kind === 'GUEST') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Guest accounts cannot access administrative credit note operations',
      );
    }
    if (!actor.roles.includes(RoleCode.MAIN_ADMIN)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_MAIN_ADMIN_REQUIRED,
        'Only the main administrator can issue credit notes',
      );
    }
    if (!actor.permissions.includes(CREDIT_NOTE_ISSUE_PERMISSION)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'You do not have permission to issue credit notes',
      );
    }
  }

  assertCanReadCreditNoteDetails(actor: AuthenticatedActor): void {
    if (actor.kind === 'CUSTOMER') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Customers must use the customer credit note endpoint',
      );
    }
    if (actor.kind === 'GUEST') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Guest accounts cannot access administrative credit note records',
      );
    }
    if (!actor.permissions.includes(CREDIT_NOTE_READ_PERMISSION)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'You do not have permission to view credit note details',
      );
    }
  }

  assertCanListAdminCreditNotes(actor: AuthenticatedActor): void {
    if (actor.kind === 'CUSTOMER') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Customers cannot access the administrative credit note list',
      );
    }
    if (actor.kind === 'GUEST') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Guest accounts cannot access administrative credit note records',
      );
    }
    if (!actor.permissions.includes(CREDIT_NOTE_READ_PERMISSION)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'You do not have permission to list credit notes',
      );
    }
  }

  assertCanDownloadAdminCreditNote(actor: AuthenticatedActor): void {
    if (actor.kind === 'CUSTOMER') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Customers must use the customer credit note download endpoint',
      );
    }
    if (actor.kind === 'GUEST') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'Guest accounts cannot access administrative credit note records',
      );
    }
    if (!actor.permissions.includes(CREDIT_NOTE_READ_PERMISSION)) {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'You do not have permission to download credit note documents',
      );
    }
  }

  assertCustomerOwnsOrderOrNotFound(
    actor: AuthenticatedActor,
    order: CustomerOrderCreditNoteOwnership | null,
    forDocumentDownload = false,
  ): asserts order is CustomerOrderCreditNoteOwnership {
    if (actor.kind === 'STAFF') {
      throw new CreditNoteException(
        HttpStatus.FORBIDDEN,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_PERMISSION_DENIED,
        'This endpoint is available to the owning customer or a verified guest',
      );
    }

    if (!order) {
      if (forDocumentDownload) {
        throw new CreditNoteException(
          HttpStatus.NOT_FOUND,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
          'The requested credit note could not be found',
        );
      }
      throw new CreditNoteException(
        HttpStatus.NOT_FOUND,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ORDER_NOT_FOUND,
        'The requested order could not be found',
      );
    }

    if (actor.kind === 'CUSTOMER') {
      if (order.customerId === actor.customerId) {
        return;
      }
      if (forDocumentDownload) {
        throw new CreditNoteException(
          HttpStatus.NOT_FOUND,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
          'The requested credit note could not be found',
        );
      }
      throw new CreditNoteException(
        HttpStatus.NOT_FOUND,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ORDER_NOT_FOUND,
        'The requested order could not be found',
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
      if (forDocumentDownload) {
        throw new CreditNoteException(
          HttpStatus.NOT_FOUND,
          CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
          'The requested credit note could not be found',
        );
      }
      throw new CreditNoteException(
        HttpStatus.NOT_FOUND,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ORDER_NOT_FOUND,
        'The requested order could not be found',
      );
    }

    if (forDocumentDownload) {
      throw new CreditNoteException(
        HttpStatus.NOT_FOUND,
        CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_NOT_FOUND,
        'The requested credit note could not be found',
      );
    }
    throw new CreditNoteException(
      HttpStatus.NOT_FOUND,
      CREDIT_NOTE_ERROR_CODES.CREDIT_NOTE_ORDER_NOT_FOUND,
      'The requested order could not be found',
    );
  }
}
