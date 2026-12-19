import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import {
  type PaymentStatusChangeSource,
  type Prisma,
  type Refund,
  RefundStatus,
} from '../../../generated/prisma/client';
import { DomainNotificationEventsService } from '../../notifications/domain-notification-events.service';
import { REFUND_ERROR_CODES, RefundException } from './refund-errors';

const ALLOWED_REFUND_TRANSITIONS: Record<RefundStatus, ReadonlyArray<RefundStatus>> = {
  [RefundStatus.PENDING_APPROVAL]: [
    RefundStatus.APPROVED,
    RefundStatus.REJECTED,
    RefundStatus.CANCELLED,
  ],
  [RefundStatus.APPROVED]: [RefundStatus.PROCESSING, RefundStatus.FAILED, RefundStatus.CANCELLED],
  [RefundStatus.PROCESSING]: [RefundStatus.PROCESSED, RefundStatus.FAILED],
  [RefundStatus.FAILED]: [RefundStatus.PROCESSING, RefundStatus.CANCELLED],
  [RefundStatus.REJECTED]: [],
  [RefundStatus.PROCESSED]: [],
  [RefundStatus.CANCELLED]: [],
};

@Injectable()
export class RefundLifecycleService {
  constructor(@Optional() private readonly domainEvents?: DomainNotificationEventsService) {}

  isTransitionAllowed(fromStatus: RefundStatus, toStatus: RefundStatus): boolean {
    return ALLOWED_REFUND_TRANSITIONS[fromStatus].includes(toStatus);
  }

  assertTransitionAllowed(fromStatus: RefundStatus, toStatus: RefundStatus): void {
    if (!this.isTransitionAllowed(fromStatus, toStatus)) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_INVALID_STATUS_TRANSITION,
        'Requested refund status transition is not permitted',
      );
    }
  }

  async recordTransition(
    input: {
      refundId: string;
      previousStatus: RefundStatus | null;
      newStatus: RefundStatus;
      changeSource: PaymentStatusChangeSource;
      actorUserId?: string;
      reason: string;
      referenceIdentifier?: string;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    if (input.previousStatus !== null) {
      this.assertTransitionAllowed(input.previousStatus, input.newStatus);
    }

    await tx.refundStatusHistory.create({
      data: {
        refundId: input.refundId,
        previousStatus: input.previousStatus,
        newStatus: input.newStatus,
        changeSource: input.changeSource,
        actorUserId: input.actorUserId ?? null,
        reason: input.reason,
        referenceIdentifier: input.referenceIdentifier ?? null,
      },
    });

    if (
      this.domainEvents &&
      (input.newStatus === RefundStatus.PROCESSING ||
        input.newStatus === RefundStatus.PROCESSED ||
        input.newStatus === RefundStatus.FAILED)
    ) {
      const refund = await tx.refund.findUnique({
        where: { id: input.refundId },
        select: { id: true, orderId: true },
      });
      if (refund) {
        void this.domainEvents.emitRefundEvent({
          refundId: refund.id,
          orderId: refund.orderId,
          eventType:
            input.newStatus === RefundStatus.PROCESSED
              ? 'REFUND_COMPLETED'
              : input.newStatus === RefundStatus.FAILED
                ? 'REFUND_FAILED'
                : 'REFUND_INITIATED',
        });
      }
    }
  }

  assertPendingApprovalForApprove(
    refund: Refund,
    actorUserId: string,
    approvalReason: string,
  ): void {
    if (refund.status === RefundStatus.APPROVED) {
      if (refund.approvedByUserId === actorUserId && refund.approvalReason === approvalReason) {
        throw new RefundException(
          HttpStatus.CONFLICT,
          REFUND_ERROR_CODES.REFUND_APPROVAL_DUPLICATE,
          'Duplicate approval request for an already approved refund',
        );
      }
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_ALREADY_APPROVED,
        'Refund has already been approved',
      );
    }

    if (refund.status === RefundStatus.REJECTED) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_ALREADY_REJECTED,
        'Refund has already been rejected',
      );
    }

    if (refund.status === RefundStatus.PROCESSED) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_ALREADY_PROCESSED,
        'Refund has already succeeded',
      );
    }

    if (refund.status === RefundStatus.PROCESSING) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_PROCESSING_IN_PROGRESS,
        'Refund is already being processed',
      );
    }

    if (refund.status !== RefundStatus.PENDING_APPROVAL) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_NOT_PENDING_APPROVAL,
        'Only refunds awaiting approval can be approved',
      );
    }
  }

  assertPendingApprovalForReject(refund: Refund): void {
    if (refund.status === RefundStatus.REJECTED) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_ALREADY_REJECTED,
        'Refund has already been rejected',
      );
    }

    if (
      refund.status === RefundStatus.APPROVED ||
      refund.status === RefundStatus.PROCESSING ||
      refund.status === RefundStatus.PROCESSED
    ) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_ALREADY_APPROVED,
        'Approved or processed refunds cannot be rejected',
      );
    }

    if (refund.status !== RefundStatus.PENDING_APPROVAL) {
      throw new RefundException(
        HttpStatus.CONFLICT,
        REFUND_ERROR_CODES.REFUND_NOT_PENDING_APPROVAL,
        'Only refunds awaiting approval can be rejected',
      );
    }
  }
}
