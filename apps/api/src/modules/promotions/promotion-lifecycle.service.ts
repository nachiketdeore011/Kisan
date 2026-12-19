import { HttpStatus, Injectable } from '@nestjs/common';
import {
  CouponStatus,
  PromotionCampaignStatus,
  PromotionUsageStatus,
} from '../../generated/prisma/client';
import { PROMOTION_ERROR_CODES, PromotionException } from './promotion-errors';

const CAMPAIGN_TRANSITIONS: Record<
  PromotionCampaignStatus,
  ReadonlyArray<PromotionCampaignStatus>
> = {
  [PromotionCampaignStatus.DRAFT]: [
    PromotionCampaignStatus.PENDING_APPROVAL,
    PromotionCampaignStatus.CANCELLED,
  ],
  [PromotionCampaignStatus.PENDING_APPROVAL]: [
    PromotionCampaignStatus.APPROVED,
    PromotionCampaignStatus.SCHEDULED,
    PromotionCampaignStatus.ACTIVE,
    PromotionCampaignStatus.REJECTED,
    PromotionCampaignStatus.CANCELLED,
  ],
  [PromotionCampaignStatus.APPROVED]: [
    PromotionCampaignStatus.SCHEDULED,
    PromotionCampaignStatus.ACTIVE,
    PromotionCampaignStatus.PAUSED,
    PromotionCampaignStatus.EXPIRED,
    PromotionCampaignStatus.CANCELLED,
  ],
  [PromotionCampaignStatus.SCHEDULED]: [
    PromotionCampaignStatus.ACTIVE,
    PromotionCampaignStatus.PAUSED,
    PromotionCampaignStatus.EXPIRED,
    PromotionCampaignStatus.CANCELLED,
  ],
  [PromotionCampaignStatus.ACTIVE]: [
    PromotionCampaignStatus.PAUSED,
    PromotionCampaignStatus.EXPIRED,
    PromotionCampaignStatus.CANCELLED,
  ],
  [PromotionCampaignStatus.PAUSED]: [
    PromotionCampaignStatus.ACTIVE,
    PromotionCampaignStatus.EXPIRED,
    PromotionCampaignStatus.CANCELLED,
  ],
  [PromotionCampaignStatus.EXPIRED]: [],
  [PromotionCampaignStatus.REJECTED]: [
    PromotionCampaignStatus.DRAFT,
    PromotionCampaignStatus.PENDING_APPROVAL,
    PromotionCampaignStatus.CANCELLED,
  ],
  [PromotionCampaignStatus.CANCELLED]: [],
};

const COUPON_TRANSITIONS: Record<CouponStatus, ReadonlyArray<CouponStatus>> = {
  [CouponStatus.DRAFT]: [CouponStatus.PENDING_APPROVAL, CouponStatus.REVOKED],
  [CouponStatus.PENDING_APPROVAL]: [
    CouponStatus.APPROVED,
    CouponStatus.ACTIVE,
    CouponStatus.REVOKED,
  ],
  [CouponStatus.APPROVED]: [
    CouponStatus.ACTIVE,
    CouponStatus.PAUSED,
    CouponStatus.EXPIRED,
    CouponStatus.REVOKED,
  ],
  [CouponStatus.ACTIVE]: [CouponStatus.PAUSED, CouponStatus.EXPIRED, CouponStatus.REVOKED],
  [CouponStatus.PAUSED]: [CouponStatus.ACTIVE, CouponStatus.EXPIRED, CouponStatus.REVOKED],
  [CouponStatus.EXPIRED]: [CouponStatus.REVOKED],
  [CouponStatus.REVOKED]: [],
};

const USAGE_TRANSITIONS: Record<PromotionUsageStatus, ReadonlyArray<PromotionUsageStatus>> = {
  [PromotionUsageStatus.AVAILABLE]: [PromotionUsageStatus.RESERVED, PromotionUsageStatus.EXPIRED],
  [PromotionUsageStatus.RESERVED]: [
    PromotionUsageStatus.CONSUMED,
    PromotionUsageStatus.RELEASED,
    PromotionUsageStatus.EXPIRED,
  ],
  [PromotionUsageStatus.CONSUMED]: [PromotionUsageStatus.RELEASED],
  [PromotionUsageStatus.RELEASED]: [],
  [PromotionUsageStatus.EXPIRED]: [],
};

@Injectable()
export class PromotionLifecycleService {
  assertValidCampaignTransition(
    current: PromotionCampaignStatus,
    target: PromotionCampaignStatus,
  ): void {
    const allowed = CAMPAIGN_TRANSITIONS[current] ?? [];
    if (!allowed.includes(target)) {
      throw new PromotionException(
        HttpStatus.CONFLICT,
        current === PromotionCampaignStatus.EXPIRED
          ? PROMOTION_ERROR_CODES.PROMOTION_EXPIRED
          : PROMOTION_ERROR_CODES.PROMOTION_NOT_ACTIVE,
        `Campaign cannot transition from ${current} to ${target}`,
      );
    }
  }

  assertValidCouponTransition(current: CouponStatus, target: CouponStatus): void {
    const allowed = COUPON_TRANSITIONS[current] ?? [];
    if (!allowed.includes(target)) {
      throw new PromotionException(
        HttpStatus.CONFLICT,
        current === CouponStatus.EXPIRED
          ? PROMOTION_ERROR_CODES.PROMOTION_EXPIRED
          : PROMOTION_ERROR_CODES.PROMOTION_NOT_ACTIVE,
        `Coupon cannot transition from ${current} to ${target}`,
      );
    }
  }

  assertValidUsageTransition(current: PromotionUsageStatus, target: PromotionUsageStatus): void {
    const allowed = USAGE_TRANSITIONS[current] ?? [];
    if (!allowed.includes(target)) {
      throw new PromotionException(
        HttpStatus.CONFLICT,
        PROMOTION_ERROR_CODES.PROMOTION_USAGE_CONFLICT,
        `Promotion usage cannot transition from ${current} to ${target}`,
      );
    }
  }
}
