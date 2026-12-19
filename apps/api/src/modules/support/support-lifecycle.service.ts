import { HttpStatus, Injectable } from '@nestjs/common';
import { SupportTicketPriority, SupportTicketStatus } from '../../generated/prisma/client';
import { SUPPORT_ERROR_CODES, SupportException } from './support-errors';

export const INITIAL_SUPPORT_CATEGORIES = [
  'ORDER_ISSUE',
  'DELIVERY_ISSUE',
  'PAYMENT_ISSUE',
  'REFUND_REQUEST',
  'PRODUCT_QUALITY',
  'PRODUCT_INFORMATION',
  'DAMAGED_OR_MISSING_ITEM',
  'INVOICE_OR_GST',
  'ACCOUNT_ISSUE',
  'OTHER',
] as const;

export interface SlaTargetMinutes {
  firstResponseMinutes: number;
  resolutionMinutes: number;
}

export interface SupportSlaConfigMap {
  byPriority: Record<SupportTicketPriority, SlaTargetMinutes>;
  byCategory?: Record<string, Partial<SlaTargetMinutes>>;
}

// Configurable internal targets only (never advertised externally as guaranteed SLAs)
export const DEFAULT_SLA_TARGETS: SupportSlaConfigMap = {
  byPriority: {
    LOW: { firstResponseMinutes: 480, resolutionMinutes: 2880 },
    NORMAL: { firstResponseMinutes: 240, resolutionMinutes: 1440 },
    HIGH: { firstResponseMinutes: 120, resolutionMinutes: 720 },
    URGENT: { firstResponseMinutes: 30, resolutionMinutes: 240 },
  },
};

const VALID_TRANSITIONS: Record<SupportTicketStatus, ReadonlyArray<SupportTicketStatus>> = {
  OPEN: [
    SupportTicketStatus.ASSIGNED,
    SupportTicketStatus.IN_PROGRESS,
    SupportTicketStatus.WAITING_FOR_CUSTOMER,
    SupportTicketStatus.WAITING_FOR_INTERNAL_TEAM,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
  ASSIGNED: [
    SupportTicketStatus.OPEN,
    SupportTicketStatus.IN_PROGRESS,
    SupportTicketStatus.WAITING_FOR_CUSTOMER,
    SupportTicketStatus.WAITING_FOR_INTERNAL_TEAM,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
  IN_PROGRESS: [
    SupportTicketStatus.ASSIGNED,
    SupportTicketStatus.WAITING_FOR_CUSTOMER,
    SupportTicketStatus.WAITING_FOR_INTERNAL_TEAM,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
  WAITING_FOR_CUSTOMER: [
    SupportTicketStatus.IN_PROGRESS,
    SupportTicketStatus.WAITING_FOR_INTERNAL_TEAM,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
  WAITING_FOR_INTERNAL_TEAM: [
    SupportTicketStatus.IN_PROGRESS,
    SupportTicketStatus.WAITING_FOR_CUSTOMER,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
  RESOLVED: [SupportTicketStatus.CLOSED, SupportTicketStatus.REOPENED],
  CLOSED: [SupportTicketStatus.REOPENED],
  REOPENED: [
    SupportTicketStatus.ASSIGNED,
    SupportTicketStatus.IN_PROGRESS,
    SupportTicketStatus.WAITING_FOR_CUSTOMER,
    SupportTicketStatus.WAITING_FOR_INTERNAL_TEAM,
    SupportTicketStatus.RESOLVED,
    SupportTicketStatus.CLOSED,
  ],
};

@Injectable()
export class SupportLifecycleService {
  assertCategoryEnabled(category: string, enabledCategories: string[]): string {
    const normalized = category.trim().toUpperCase();
    if (!enabledCategories.includes(normalized)) {
      throw new SupportException(
        HttpStatus.BAD_REQUEST,
        SUPPORT_ERROR_CODES.SUPPORT_CATEGORY_INVALID,
        `Support category '${category}' is not enabled or supported`,
        [{ field: 'category', code: 'UNSUPPORTED_CATEGORY', message: 'Invalid support category' }],
      );
    }
    return normalized;
  }

  assertValidTransition(
    fromStatus: SupportTicketStatus,
    toStatus: SupportTicketStatus,
    options: { allowReopenClosed?: boolean } = {},
  ): void {
    if (fromStatus === toStatus) {
      return;
    }

    if (fromStatus === SupportTicketStatus.CLOSED && toStatus === SupportTicketStatus.REOPENED) {
      if (!options.allowReopenClosed) {
        throw new SupportException(
          HttpStatus.CONFLICT,
          SUPPORT_ERROR_CODES.SUPPORT_INVALID_STATUS_TRANSITION,
          'Closed support tickets cannot be reopened under the current policy',
        );
      }
      return;
    }

    const allowed = VALID_TRANSITIONS[fromStatus] ?? [];
    if (!allowed.includes(toStatus)) {
      throw new SupportException(
        HttpStatus.CONFLICT,
        SUPPORT_ERROR_CODES.SUPPORT_INVALID_STATUS_TRANSITION,
        `Transition from ${fromStatus} to ${toStatus} is not permitted`,
      );
    }
  }

  assertCustomerCanReopen(params: {
    status: SupportTicketStatus;
    resolvedAt: Date | null;
    closedAt: Date | null;
    allowReopenResolved: boolean;
    allowReopenClosed: boolean;
    reopenWindowDays: number;
    now?: Date;
  }): void {
    const now = params.now ?? new Date();

    if (params.status === SupportTicketStatus.RESOLVED) {
      if (!params.allowReopenResolved) {
        throw new SupportException(
          HttpStatus.CONFLICT,
          SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_REOPENABLE,
          'Reopening resolved tickets is disabled by policy',
        );
      }
      if (params.resolvedAt) {
        const deadlineMs =
          params.resolvedAt.getTime() + params.reopenWindowDays * 24 * 60 * 60 * 1000;
        if (now.getTime() > deadlineMs) {
          throw new SupportException(
            HttpStatus.CONFLICT,
            SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_REOPENABLE,
            `Resolved ticket can only be reopened within ${params.reopenWindowDays} days`,
          );
        }
      }
      return;
    }

    if (params.status === SupportTicketStatus.CLOSED && params.allowReopenClosed) {
      const anchor = params.closedAt ?? params.resolvedAt;
      if (anchor) {
        const deadlineMs = anchor.getTime() + params.reopenWindowDays * 24 * 60 * 60 * 1000;
        if (now.getTime() <= deadlineMs) {
          return;
        }
      }
    }

    throw new SupportException(
      HttpStatus.CONFLICT,
      SUPPORT_ERROR_CODES.SUPPORT_TICKET_NOT_REOPENABLE,
      `Ticket in status ${params.status} cannot be reopened`,
    );
  }

  computeSlaTargetsUtc(params: {
    createdAt: Date;
    priority: SupportTicketPriority;
    category: string;
    slaConfig: SupportSlaConfigMap;
  }): {
    firstResponseTargetAt: Date;
    resolutionTargetAt: Date;
    createdDateIst: string;
  } {
    const base =
      params.slaConfig.byPriority[params.priority] ?? DEFAULT_SLA_TARGETS.byPriority.NORMAL;
    const catOverride = params.slaConfig.byCategory?.[params.category];
    const firstMinutes = catOverride?.firstResponseMinutes ?? base.firstResponseMinutes;
    const resMinutes = catOverride?.resolutionMinutes ?? base.resolutionMinutes;

    const firstResponseTargetAt = new Date(params.createdAt.getTime() + firstMinutes * 60_000);
    const resolutionTargetAt = new Date(params.createdAt.getTime() + resMinutes * 60_000);

    const createdDateIst = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(params.createdAt);

    return {
      firstResponseTargetAt,
      resolutionTargetAt,
      createdDateIst,
    };
  }

  isTicketOverdue(params: {
    status: SupportTicketStatus;
    firstResponseAt: Date | null;
    slaFirstResponseTargetAt: Date | null;
    slaResolutionTargetAt: Date | null;
    now?: Date;
  }): { firstResponseOverdue: boolean; resolutionOverdue: boolean; isOverdue: boolean } {
    if (
      params.status === SupportTicketStatus.RESOLVED ||
      params.status === SupportTicketStatus.CLOSED
    ) {
      return { firstResponseOverdue: false, resolutionOverdue: false, isOverdue: false };
    }

    const nowMs = (params.now ?? new Date()).getTime();
    const firstResponseOverdue =
      !params.firstResponseAt &&
      params.slaFirstResponseTargetAt !== null &&
      nowMs > params.slaFirstResponseTargetAt.getTime();
    const resolutionOverdue =
      params.slaResolutionTargetAt !== null && nowMs > params.slaResolutionTargetAt.getTime();

    return {
      firstResponseOverdue,
      resolutionOverdue,
      isOverdue: firstResponseOverdue || resolutionOverdue,
    };
  }
}
