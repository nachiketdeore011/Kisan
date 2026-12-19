import {
  CouponStatus,
  PromotionCampaignStatus,
  PromotionUsageStatus,
} from '../../../generated/prisma/client';
import { PROMOTION_ERROR_CODES, PromotionException } from '../promotion-errors';
import { PromotionLifecycleService } from '../promotion-lifecycle.service';

describe('PromotionLifecycleService', () => {
  const lifecycle = new PromotionLifecycleService();

  it('allows valid campaign transitions and blocks expired/cancelled transitions', () => {
    expect(() =>
      lifecycle.assertValidCampaignTransition(
        PromotionCampaignStatus.DRAFT,
        PromotionCampaignStatus.PENDING_APPROVAL,
      ),
    ).not.toThrow();
    expect(() =>
      lifecycle.assertValidCampaignTransition(
        PromotionCampaignStatus.PENDING_APPROVAL,
        PromotionCampaignStatus.ACTIVE,
      ),
    ).not.toThrow();
    expect(() =>
      lifecycle.assertValidCampaignTransition(
        PromotionCampaignStatus.ACTIVE,
        PromotionCampaignStatus.PAUSED,
      ),
    ).not.toThrow();
    expect(() =>
      lifecycle.assertValidCampaignTransition(
        PromotionCampaignStatus.PAUSED,
        PromotionCampaignStatus.ACTIVE,
      ),
    ).not.toThrow();

    try {
      lifecycle.assertValidCampaignTransition(
        PromotionCampaignStatus.EXPIRED,
        PromotionCampaignStatus.ACTIVE,
      );
      throw new Error('Expected PromotionException');
    } catch (err) {
      expect(err).toBeInstanceOf(PromotionException);
      expect((err as PromotionException).errorCode).toBe(PROMOTION_ERROR_CODES.PROMOTION_EXPIRED);
    }

    expect(() =>
      lifecycle.assertValidCampaignTransition(
        PromotionCampaignStatus.DRAFT,
        PromotionCampaignStatus.ACTIVE,
      ),
    ).toThrow(PromotionException);
  });

  it('allows valid coupon transitions and blocks reviving revoked coupons', () => {
    expect(() =>
      lifecycle.assertValidCouponTransition(CouponStatus.PENDING_APPROVAL, CouponStatus.ACTIVE),
    ).not.toThrow();
    expect(() =>
      lifecycle.assertValidCouponTransition(CouponStatus.ACTIVE, CouponStatus.PAUSED),
    ).not.toThrow();
    expect(() =>
      lifecycle.assertValidCouponTransition(CouponStatus.PAUSED, CouponStatus.REVOKED),
    ).not.toThrow();
    expect(() =>
      lifecycle.assertValidCouponTransition(CouponStatus.REVOKED, CouponStatus.ACTIVE),
    ).toThrow(PromotionException);
  });

  it('enforces usage state transitions cleanly', () => {
    expect(() =>
      lifecycle.assertValidUsageTransition(
        PromotionUsageStatus.RESERVED,
        PromotionUsageStatus.CONSUMED,
      ),
    ).not.toThrow();
    expect(() =>
      lifecycle.assertValidUsageTransition(
        PromotionUsageStatus.RESERVED,
        PromotionUsageStatus.RELEASED,
      ),
    ).not.toThrow();
    expect(() =>
      lifecycle.assertValidUsageTransition(
        PromotionUsageStatus.RELEASED,
        PromotionUsageStatus.CONSUMED,
      ),
    ).toThrow(PromotionException);
  });
});
