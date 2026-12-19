import { HttpStatus, Injectable } from '@nestjs/common';
import {
  FulfilmentExecutionType,
  FulfilmentLifecycleStatus,
  OrderFulfilmentStatus,
  OrderStatus,
} from '../../generated/prisma/client';
import { FULFILMENT_ERROR_CODES, FulfilmentException } from './fulfilment-errors';

const TRANSITION_MAP: Record<
  FulfilmentLifecycleStatus,
  ReadonlyArray<FulfilmentLifecycleStatus>
> = {
  CREATED: [FulfilmentLifecycleStatus.SCHEDULED, FulfilmentLifecycleStatus.CANCELLED],
  SCHEDULED: [
    FulfilmentLifecycleStatus.PROCESSING,
    FulfilmentLifecycleStatus.PACKED,
    FulfilmentLifecycleStatus.ASSIGNED,
    FulfilmentLifecycleStatus.RESCHEDULED,
    FulfilmentLifecycleStatus.CANCELLED,
  ],
  PROCESSING: [
    FulfilmentLifecycleStatus.PACKED,
    FulfilmentLifecycleStatus.ASSIGNED,
    FulfilmentLifecycleStatus.RESCHEDULED,
    FulfilmentLifecycleStatus.CANCELLED,
  ],
  PACKED: [
    FulfilmentLifecycleStatus.READY_FOR_PICKUP,
    FulfilmentLifecycleStatus.ASSIGNED,
    FulfilmentLifecycleStatus.DISPATCHED,
    FulfilmentLifecycleStatus.RESCHEDULED,
    FulfilmentLifecycleStatus.CANCELLED,
  ],
  READY_FOR_PICKUP: [
    FulfilmentLifecycleStatus.PICKED_UP,
    FulfilmentLifecycleStatus.RESCHEDULED,
    FulfilmentLifecycleStatus.CANCELLED,
  ],
  ASSIGNED: [
    FulfilmentLifecycleStatus.PROCESSING,
    FulfilmentLifecycleStatus.PACKED,
    FulfilmentLifecycleStatus.DISPATCHED,
    FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
    FulfilmentLifecycleStatus.RESCHEDULED,
    FulfilmentLifecycleStatus.CANCELLED,
  ],
  DISPATCHED: [
    FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
    FulfilmentLifecycleStatus.DELIVERY_FAILED,
    FulfilmentLifecycleStatus.CANCELLED,
  ],
  OUT_FOR_DELIVERY: [
    FulfilmentLifecycleStatus.DELIVERED,
    FulfilmentLifecycleStatus.DELIVERY_FAILED,
  ],
  DELIVERY_FAILED: [
    FulfilmentLifecycleStatus.RESCHEDULED,
    FulfilmentLifecycleStatus.ASSIGNED,
    FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
    FulfilmentLifecycleStatus.CANCELLED,
  ],
  RESCHEDULED: [
    FulfilmentLifecycleStatus.PROCESSING,
    FulfilmentLifecycleStatus.PACKED,
    FulfilmentLifecycleStatus.READY_FOR_PICKUP,
    FulfilmentLifecycleStatus.ASSIGNED,
    FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
    FulfilmentLifecycleStatus.CANCELLED,
  ],
  DELIVERED: [],
  PICKED_UP: [],
  CANCELLED: [],
};

const DELIVERY_ONLY_STATUSES = new Set<FulfilmentLifecycleStatus>([
  FulfilmentLifecycleStatus.DISPATCHED,
  FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
  FulfilmentLifecycleStatus.DELIVERED,
  FulfilmentLifecycleStatus.DELIVERY_FAILED,
]);

const PICKUP_ONLY_STATUSES = new Set<FulfilmentLifecycleStatus>([
  FulfilmentLifecycleStatus.READY_FOR_PICKUP,
  FulfilmentLifecycleStatus.PICKED_UP,
]);

const COMPLETED_STATUSES = new Set<FulfilmentLifecycleStatus>([
  FulfilmentLifecycleStatus.DELIVERED,
  FulfilmentLifecycleStatus.PICKED_UP,
]);

const AGENT_PERMITTED_STATUSES = new Set<FulfilmentLifecycleStatus>([
  FulfilmentLifecycleStatus.DISPATCHED,
  FulfilmentLifecycleStatus.OUT_FOR_DELIVERY,
]);

@Injectable()
export class FulfilmentLifecycleService {
  assertValidTransition(params: {
    fulfilmentType: FulfilmentExecutionType;
    currentStatus: FulfilmentLifecycleStatus;
    targetStatus: FulfilmentLifecycleStatus;
    verified?: boolean;
  }): void {
    if (COMPLETED_STATUSES.has(params.currentStatus)) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_ALREADY_COMPLETED,
        `Fulfilment is already completed in status ${params.currentStatus}`,
      );
    }

    if (params.currentStatus === params.targetStatus) {
      return;
    }

    if (
      params.fulfilmentType === FulfilmentExecutionType.STORE_PICKUP &&
      DELIVERY_ONLY_STATUSES.has(params.targetStatus)
    ) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_INVALID_STATUS_TRANSITION,
        `Status ${params.targetStatus} is not applicable to STORE_PICKUP fulfilments`,
      );
    }

    if (
      params.fulfilmentType === FulfilmentExecutionType.HOME_DELIVERY &&
      PICKUP_ONLY_STATUSES.has(params.targetStatus)
    ) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_INVALID_STATUS_TRANSITION,
        `Status ${params.targetStatus} is not applicable to HOME_DELIVERY fulfilments`,
      );
    }

    const allowed = TRANSITION_MAP[params.currentStatus] ?? [];
    if (!allowed.includes(params.targetStatus)) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_INVALID_STATUS_TRANSITION,
        `Transition from ${params.currentStatus} to ${params.targetStatus} is not permitted`,
      );
    }

    if (COMPLETED_STATUSES.has(params.targetStatus) && !params.verified) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_VERIFICATION_FAILED,
        `Completion transition to ${params.targetStatus} requires successful OTP or QR verification`,
      );
    }
  }

  assertDeliveryAgentStatusAllowed(targetStatus: FulfilmentLifecycleStatus): void {
    if (!AGENT_PERMITTED_STATUSES.has(targetStatus)) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_INVALID_STATUS_TRANSITION,
        'Delivery agents may only update delivery transit statuses (DISPATCHED, OUT_FOR_DELIVERY); completion requires verification',
      );
    }
  }

  mapToOrderStatus(status: FulfilmentLifecycleStatus): OrderStatus | null {
    switch (status) {
      case FulfilmentLifecycleStatus.CREATED:
      case FulfilmentLifecycleStatus.SCHEDULED:
        return OrderStatus.CONFIRMED;
      case FulfilmentLifecycleStatus.PROCESSING:
        return OrderStatus.PROCESSING;
      case FulfilmentLifecycleStatus.PACKED:
        return OrderStatus.PACKED;
      case FulfilmentLifecycleStatus.READY_FOR_PICKUP:
        return OrderStatus.READY_FOR_PICKUP;
      case FulfilmentLifecycleStatus.DISPATCHED:
      case FulfilmentLifecycleStatus.OUT_FOR_DELIVERY:
        return OrderStatus.DISPATCHED;
      case FulfilmentLifecycleStatus.DELIVERED:
        return OrderStatus.DELIVERED;
      case FulfilmentLifecycleStatus.PICKED_UP:
        return OrderStatus.COMPLETED;
      case FulfilmentLifecycleStatus.CANCELLED:
        return OrderStatus.CANCELLED;
      case FulfilmentLifecycleStatus.ASSIGNED:
      case FulfilmentLifecycleStatus.DELIVERY_FAILED:
      case FulfilmentLifecycleStatus.RESCHEDULED:
        return null;
    }
  }

  mapToLegacyOrderFulfilmentStatus(status: FulfilmentLifecycleStatus): OrderFulfilmentStatus {
    switch (status) {
      case FulfilmentLifecycleStatus.CREATED:
        return OrderFulfilmentStatus.PENDING;
      case FulfilmentLifecycleStatus.SCHEDULED:
      case FulfilmentLifecycleStatus.ASSIGNED:
      case FulfilmentLifecycleStatus.RESCHEDULED:
      case FulfilmentLifecycleStatus.DELIVERY_FAILED:
        return OrderFulfilmentStatus.SCHEDULED;
      case FulfilmentLifecycleStatus.PROCESSING:
      case FulfilmentLifecycleStatus.PACKED:
        return OrderFulfilmentStatus.PACKING;
      case FulfilmentLifecycleStatus.READY_FOR_PICKUP:
        return OrderFulfilmentStatus.READY_FOR_PICKUP;
      case FulfilmentLifecycleStatus.DISPATCHED:
      case FulfilmentLifecycleStatus.OUT_FOR_DELIVERY:
        return OrderFulfilmentStatus.OUT_FOR_DELIVERY;
      case FulfilmentLifecycleStatus.DELIVERED:
        return OrderFulfilmentStatus.DELIVERED;
      case FulfilmentLifecycleStatus.PICKED_UP:
        return OrderFulfilmentStatus.PICKED_UP;
      case FulfilmentLifecycleStatus.CANCELLED:
        return OrderFulfilmentStatus.CANCELLED;
    }
  }

  toIstDateString(date: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }

  parseIsoDateAsUtcMidnight(dateStr: string): Date {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) {
      throw new FulfilmentException(
        HttpStatus.BAD_REQUEST,
        FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
        `Invalid date format '${dateStr}'; expected YYYY-MM-DD`,
      );
    }
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const utcDate = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
    if (
      utcDate.getUTCFullYear() !== year ||
      utcDate.getUTCMonth() !== month - 1 ||
      utcDate.getUTCDate() !== day
    ) {
      throw new FulfilmentException(
        HttpStatus.BAD_REQUEST,
        FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
        `Invalid calendar date '${dateStr}'`,
      );
    }
    return utcDate;
  }

  computeSundayCutoffUtc(params: {
    targetSundayDate: Date;
    cutoffWeekday: number;
    cutoffTime: string;
    prepOffsetDays: number;
    timezone: string;
  }): { cutoffAtUtc: Date; preparationDateIst: string; sundayDateIst: string } {
    if (params.timezone !== 'Asia/Kolkata') {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
        `Unsupported preorder timezone '${params.timezone}'`,
      );
    }

    const sundayDateIst = params.targetSundayDate.toISOString().slice(0, 10);
    const weekday = params.targetSundayDate.getUTCDay();
    if (weekday !== 0) {
      throw new FulfilmentException(
        HttpStatus.BAD_REQUEST,
        FULFILMENT_ERROR_CODES.FULFILMENT_REQUEST_INVALID,
        `Target preorder date ${sundayDateIst} must fall on a Sunday`,
      );
    }

    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(params.cutoffTime.trim());
    if (!timeMatch) {
      throw new FulfilmentException(
        HttpStatus.CONFLICT,
        FULFILMENT_ERROR_CODES.FULFILMENT_CONFIGURATION_MISSING,
        'Sunday preorder cutoff time is invalid or missing',
      );
    }

    const daysBeforeSunday = params.cutoffWeekday === 0 ? 0 : 7 - params.cutoffWeekday;
    const cutoffIstCalendarMs =
      params.targetSundayDate.getTime() - daysBeforeSunday * 24 * 60 * 60 * 1000;
    const cutoffDateStr = new Date(cutoffIstCalendarMs).toISOString().slice(0, 10);
    const cutoffAtUtc = new Date(`${cutoffDateStr}T${timeMatch[1]}:${timeMatch[2]}:00.000+05:30`);

    const prepDateMs =
      params.targetSundayDate.getTime() - params.prepOffsetDays * 24 * 60 * 60 * 1000;
    const preparationDateIst = new Date(prepDateMs).toISOString().slice(0, 10);

    return {
      cutoffAtUtc,
      preparationDateIst,
      sundayDateIst,
    };
  }
}
