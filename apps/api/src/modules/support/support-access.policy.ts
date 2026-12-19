import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { GuestOtpVerificationStatus, RoleCode } from '../../generated/prisma/client';
import { SUPPORT_ERROR_CODES, type SupportErrorCode, SupportException } from './support-errors';

export const SUPPORT_TICKETS_READ_PERMISSION = 'support.tickets.read';
export const SUPPORT_TICKETS_ASSIGN_PERMISSION = 'support.tickets.assign';
export const SUPPORT_TICKETS_MANAGE_PERMISSION = 'support.tickets.manage';
export const SUPPORT_TICKETS_REPLY_PERMISSION = 'support.tickets.reply';
export const SUPPORT_TICKETS_INTERNAL_NOTES_PERMISSION = 'support.tickets.internal-notes';
export const SUPPORT_TICKETS_SLA_READ_PERMISSION = 'support.tickets.sla.read';

export interface TicketOwnershipTarget {
  id: string;
  customerId: string | null;
  guestOrderId: string | null;
  orderId: string | null;
}

@Injectable()
export class SupportAccessPolicy {
  assertCustomerOrVerifiedGuest(
    actor: AuthenticatedActor,
    deniedMessage = 'This endpoint is available to customers or verified guests',
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' | 'GUEST' }> {
    if (actor.kind === 'STAFF') {
      throw new SupportException(
        HttpStatus.FORBIDDEN,
        SUPPORT_ERROR_CODES.SUPPORT_CUSTOMER_ACCESS_REQUIRED,
        deniedMessage,
      );
    }
  }

  assertActorOwnsTicketOrNotFound(
    actor: Extract<AuthenticatedActor, { kind: 'CUSTOMER' | 'GUEST' }>,
    ticket: TicketOwnershipTarget | null,
    notFoundCode: SupportErrorCode = SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
    notFoundMessage = 'The requested support ticket could not be found',
  ): asserts ticket is TicketOwnershipTarget {
    if (!ticket) {
      throw new SupportException(HttpStatus.NOT_FOUND, notFoundCode, notFoundMessage);
    }

    if (actor.kind === 'CUSTOMER') {
      if (ticket.customerId === actor.customerId) {
        return;
      }
      throw new SupportException(HttpStatus.NOT_FOUND, notFoundCode, notFoundMessage);
    }

    // Verified guest: ONLY tickets directly linked to their verified guest order
    if (ticket.guestOrderId === actor.orderId) {
      return;
    }
    throw new SupportException(HttpStatus.NOT_FOUND, notFoundCode, notFoundMessage);
  }

  assertGuestOrderVerifiedForTicket(
    actor: Extract<AuthenticatedActor, { kind: 'GUEST' }>,
    order: {
      id: string;
      customerId: string | null;
      guestOtpVerificationStatus: GuestOtpVerificationStatus;
      guestOtpVerificationRef: string | null;
    } | null,
  ): void {
    if (
      !order ||
      order.id !== actor.orderId ||
      order.customerId !== null ||
      order.guestOtpVerificationStatus !== GuestOtpVerificationStatus.VERIFIED ||
      order.guestOtpVerificationRef !== actor.otpVerificationRef
    ) {
      throw new SupportException(
        HttpStatus.NOT_FOUND,
        SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_FOUND,
        'The requested support ticket could not be found',
      );
    }
  }

  assertStaffPermission(
    actor: AuthenticatedActor,
    permission: string,
    deniedMessage: string,
    options?: {
      nonStaffCode?: SupportErrorCode;
      nonStaffMessage?: string;
      missingPermCode?: SupportErrorCode;
    },
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new SupportException(
        HttpStatus.FORBIDDEN,
        options?.nonStaffCode ?? SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
        options?.nonStaffMessage ?? 'Customers cannot access administrative support records',
      );
    }

    if (!actor.permissions.includes(permission)) {
      throw new SupportException(
        HttpStatus.FORBIDDEN,
        options?.missingPermCode ?? SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
        deniedMessage,
      );
    }
  }

  assertCanReadSlaDashboard(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF') {
      throw new SupportException(
        HttpStatus.FORBIDDEN,
        SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
        'Customers cannot access the administrative support SLA dashboard',
      );
    }

    if (!actor.permissions.includes(SUPPORT_TICKETS_SLA_READ_PERMISSION)) {
      throw new SupportException(
        HttpStatus.FORBIDDEN,
        SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
        'You do not have permission to view the support SLA dashboard',
      );
    }
  }

  hasCrossQueueScope(actor: Extract<AuthenticatedActor, { kind: 'STAFF' }>): boolean {
    return (
      actor.roles.includes(RoleCode.MAIN_ADMIN) ||
      actor.roles.includes(RoleCode.OPERATIONS_MANAGER) ||
      actor.roles.includes(RoleCode.READ_ONLY_ANALYST)
    );
  }

  assertStaffTicketQueueScope(
    actor: Extract<AuthenticatedActor, { kind: 'STAFF' }>,
    ticket: { assignedStaffUserId: string | null },
    deniedMessage = 'You do not have permission to access support tickets outside your assigned queue',
  ): void {
    if (this.hasCrossQueueScope(actor)) {
      return;
    }
    if (ticket.assignedStaffUserId === null || ticket.assignedStaffUserId === actor.userId) {
      return;
    }
    throw new SupportException(
      HttpStatus.FORBIDDEN,
      SUPPORT_ERROR_CODES.SUPPORT_PERMISSION_DENIED,
      deniedMessage,
    );
  }

  canStaffViewInternalNotes(actor: Extract<AuthenticatedActor, { kind: 'STAFF' }>): boolean {
    return actor.permissions.includes(SUPPORT_TICKETS_INTERNAL_NOTES_PERMISSION);
  }
}
