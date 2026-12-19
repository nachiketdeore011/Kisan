import { HttpStatus, Injectable } from '@nestjs/common';
import {
  OrderStatusActorType,
  Prisma,
  PromotionAuditEventType,
  PromotionCampaignStatus,
  PromotionUsageStatus,
} from '../../generated/prisma/client';
import { PROMOTION_ERROR_CODES, PromotionException } from './promotion-errors';
import { PromotionLifecycleService } from './promotion-lifecycle.service';
import { PromotionRepository } from './promotion.repository';
import type { AppliedPromotionBreakdown } from './promotion-engine.service';

const ACTIVE_USAGE_STATUSES: PromotionUsageStatus[] = [
  PromotionUsageStatus.RESERVED,
  PromotionUsageStatus.CONSUMED,
];

@Injectable()
export class PromotionUsageService {
  constructor(
    private readonly repository: PromotionRepository,
    private readonly lifecycleService: PromotionLifecycleService,
  ) {}

  async reserveUsagesForOrder(
    params: {
      orderId: string;
      cartId: string | null;
      customerId: string;
      businessProfileId: string | null;
      appliedPromotions: AppliedPromotionBreakdown[];
      actorUserId?: string | null;
      idempotencyKey?: string | null;
      correlationId?: string | null;
      reservationWindowMinutes?: number;
    },
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + (params.reservationWindowMinutes ?? 30) * 60 * 1000);

    for (let idx = 0; idx < params.appliedPromotions.length; idx++) {
      const promo = params.appliedPromotions[idx]!;
      const lineIdempotencyKey = params.idempotencyKey
        ? `${params.idempotencyKey}:${promo.campaignId}:${promo.couponId ?? 'AUTO'}`
        : null;

      if (lineIdempotencyKey) {
        const existingByIdemp = await tx.promotionUsage.findUnique({
          where: { idempotencyKey: lineIdempotencyKey },
        });
        if (existingByIdemp) {
          if (
            existingByIdemp.orderId === params.orderId &&
            existingByIdemp.campaignId === promo.campaignId &&
            existingByIdemp.couponId === promo.couponId
          ) {
            continue;
          }
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.PROMOTION_IDEMPOTENCY_CONFLICT,
            'Promotion reservation idempotency key reused with conflicting order context',
          );
        }
      }

      // Lock campaign row & coupon row inside PostgreSQL transaction to prevent race bypasses
      await this.repository.lockCampaignForUpdate(promo.campaignId, tx);
      if (promo.couponId) {
        await this.repository.lockCouponForUpdate(promo.couponId, tx);
      }

      const campaign = await tx.promotionCampaign.findUnique({
        where: { id: promo.campaignId },
      });
      if (!campaign) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
          'Promotion campaign no longer exists',
        );
      }

      if (campaign.globalUsageLimit !== null) {
        const campGlobal = await tx.promotionUsage.count({
          where: { campaignId: campaign.id, usageStatus: { in: ACTIVE_USAGE_STATUSES } },
        });
        if (campGlobal >= campaign.globalUsageLimit) {
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.COUPON_USAGE_LIMIT_REACHED,
            'Campaign global usage limit has been reached concurrently',
          );
        }
      }

      if (campaign.perCustomerUsageLimit !== null) {
        const campCust = await tx.promotionUsage.count({
          where: {
            campaignId: campaign.id,
            customerId: params.customerId,
            usageStatus: { in: ACTIVE_USAGE_STATUSES },
          },
        });
        if (campCust >= campaign.perCustomerUsageLimit) {
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.COUPON_CUSTOMER_LIMIT_REACHED,
            'Per-customer campaign limit reached',
          );
        }
      }

      if (promo.couponId) {
        const coupon = await tx.coupon.findUnique({ where: { id: promo.couponId } });
        if (!coupon || !coupon.isActive) {
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.PROMOTION_NOT_ACTIVE,
            'Coupon is no longer active',
          );
        }
        if (coupon.globalUsageLimit !== null) {
          const used = await tx.promotionUsage.count({
            where: { couponId: coupon.id, usageStatus: { in: ACTIVE_USAGE_STATUSES } },
          });
          if (used >= coupon.globalUsageLimit) {
            throw new PromotionException(
              HttpStatus.CONFLICT,
              PROMOTION_ERROR_CODES.COUPON_USAGE_LIMIT_REACHED,
              'Coupon usage limit reached during checkout reservation',
            );
          }
        }
        if (coupon.perCustomerUsageLimit !== null) {
          const custUsed = await tx.promotionUsage.count({
            where: {
              couponId: coupon.id,
              customerId: params.customerId,
              usageStatus: { in: ACTIVE_USAGE_STATUSES },
            },
          });
          if (custUsed >= coupon.perCustomerUsageLimit) {
            throw new PromotionException(
              HttpStatus.CONFLICT,
              PROMOTION_ERROR_CODES.COUPON_CUSTOMER_LIMIT_REACHED,
              'Per-customer coupon limit reached during checkout reservation',
            );
          }
        }
        if (params.businessProfileId && coupon.businessSpecificLimit !== null) {
          const bizUsed = await tx.promotionUsage.count({
            where: {
              couponId: coupon.id,
              businessProfileId: params.businessProfileId,
              usageStatus: { in: ACTIVE_USAGE_STATUSES },
            },
          });
          if (bizUsed >= coupon.businessSpecificLimit) {
            throw new PromotionException(
              HttpStatus.CONFLICT,
              PROMOTION_ERROR_CODES.COUPON_CUSTOMER_LIMIT_REACHED,
              'Business coupon limit reached during checkout reservation',
            );
          }
        }
      }

      const usage = await tx.promotionUsage.create({
        data: {
          campaignId: promo.campaignId,
          ruleId: promo.ruleId,
          couponId: promo.couponId,
          customerId: params.customerId,
          businessProfileId: params.businessProfileId,
          cartId: params.cartId,
          orderId: params.orderId,
          idempotencyKey: lineIdempotencyKey,
          discountAmountPaise: promo.discountAmountPaise,
          usageStatus: PromotionUsageStatus.RESERVED,
          reservationExpiresAt: expiresAt,
          reservedAt: now,
          metadata: {
            couponCode: promo.couponCode,
            promotionType: promo.promotionType,
          },
        },
      });

      await this.repository.recordUsageHistory(
        {
          usageId: usage.id,
          previousStatus: PromotionUsageStatus.AVAILABLE,
          newStatus: PromotionUsageStatus.RESERVED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: params.actorUserId ?? null,
          reason: 'Promotion usage reserved at checkout',
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          campaignId: promo.campaignId,
          couponId: promo.couponId,
          usageId: usage.id,
          orderId: params.orderId,
          eventType: PromotionAuditEventType.USAGE_RESERVED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: params.actorUserId ?? null,
          correlationId: params.correlationId ?? null,
          metadata: { discountAmountPaise: promo.discountAmountPaise },
        },
        tx,
      );
    }
  }

  async consumeUsagesForOrder(
    orderId: string,
    actorType: OrderStatusActorType,
    actorUserId: string | null,
    reason: string,
    correlationId: string | undefined,
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const usages = await tx.promotionUsage.findMany({
      where: { orderId, usageStatus: PromotionUsageStatus.RESERVED },
    });
    if (usages.length === 0) {
      return 0;
    }

    const now = new Date();
    let count = 0;
    for (const usage of usages) {
      this.lifecycleService.assertValidUsageTransition(
        usage.usageStatus,
        PromotionUsageStatus.CONSUMED,
      );
      const updated = await tx.promotionUsage.updateMany({
        where: { id: usage.id, usageStatus: PromotionUsageStatus.RESERVED },
        data: {
          usageStatus: PromotionUsageStatus.CONSUMED,
          consumedAt: now,
        },
      });
      if (updated.count === 1) {
        count += 1;
        await this.repository.recordUsageHistory(
          {
            usageId: usage.id,
            previousStatus: PromotionUsageStatus.RESERVED,
            newStatus: PromotionUsageStatus.CONSUMED,
            actorType,
            actorUserId,
            reason,
          },
          tx,
        );
        await this.repository.recordAuditEvent(
          {
            campaignId: usage.campaignId,
            couponId: usage.couponId,
            usageId: usage.id,
            orderId,
            eventType: PromotionAuditEventType.USAGE_CONSUMED,
            actorType,
            actorUserId,
            reason,
            correlationId: correlationId ?? null,
          },
          tx,
        );
      }
    }

    return count;
  }

  async releaseUsagesForOrder(
    orderId: string,
    reason: string,
    actorType: OrderStatusActorType,
    actorUserId: string | null,
    correlationId?: string,
    tx?: Prisma.TransactionClient,
  ): Promise<number> {
    const exec = async (db: Prisma.TransactionClient): Promise<number> => {
      const usages = await db.promotionUsage.findMany({
        where: {
          orderId,
          usageStatus: { in: ACTIVE_USAGE_STATUSES },
        },
      });
      if (usages.length === 0) {
        return 0;
      }

      const now = new Date();
      let count = 0;
      for (const usage of usages) {
        this.lifecycleService.assertValidUsageTransition(
          usage.usageStatus,
          PromotionUsageStatus.RELEASED,
        );
        const updated = await db.promotionUsage.updateMany({
          where: { id: usage.id, usageStatus: usage.usageStatus },
          data: {
            usageStatus: PromotionUsageStatus.RELEASED,
            releasedAt: now,
            releaseReason: reason,
          },
        });
        if (updated.count === 1) {
          count += 1;
          await this.repository.recordUsageHistory(
            {
              usageId: usage.id,
              previousStatus: usage.usageStatus,
              newStatus: PromotionUsageStatus.RELEASED,
              actorType,
              actorUserId,
              reason,
            },
            db,
          );
          await this.repository.recordAuditEvent(
            {
              campaignId: usage.campaignId,
              couponId: usage.couponId,
              usageId: usage.id,
              orderId,
              eventType: PromotionAuditEventType.USAGE_RELEASED,
              actorType,
              actorUserId,
              reason,
              correlationId: correlationId ?? null,
            },
            db,
          );
        }
      }
      return count;
    };

    if (tx) {
      return exec(tx);
    }
    return this.repository.runInTransaction(exec);
  }

  async expireAbandonedReservations(limit = 100): Promise<{ expiredCount: number }> {
    const now = new Date();
    return this.repository.runInTransaction(async (tx) => {
      const due = await tx.promotionUsage.findMany({
        where: {
          usageStatus: PromotionUsageStatus.RESERVED,
          reservationExpiresAt: { lte: now },
        },
        take: limit,
      });
      if (due.length === 0) {
        return { expiredCount: 0 };
      }

      let expiredCount = 0;
      for (const usage of due) {
        const updated = await tx.promotionUsage.updateMany({
          where: { id: usage.id, usageStatus: PromotionUsageStatus.RESERVED },
          data: {
            usageStatus: PromotionUsageStatus.EXPIRED,
            expiredAt: now,
            releaseReason: 'Abandoned checkout reservation expired',
          },
        });
        if (updated.count === 1) {
          expiredCount += 1;
          await this.repository.recordUsageHistory(
            {
              usageId: usage.id,
              previousStatus: PromotionUsageStatus.RESERVED,
              newStatus: PromotionUsageStatus.EXPIRED,
              actorType: OrderStatusActorType.SYSTEM,
              reason: 'Reservation window elapsed without payment capture',
            },
            tx,
          );
          await this.repository.recordAuditEvent(
            {
              campaignId: usage.campaignId,
              couponId: usage.couponId,
              usageId: usage.id,
              orderId: usage.orderId,
              eventType: PromotionAuditEventType.USAGE_EXPIRED,
              actorType: OrderStatusActorType.SYSTEM,
              reason: 'Reservation window elapsed',
            },
            tx,
          );
        }
      }

      // Synchronize scheduled & expired campaign statuses cleanly
      await tx.promotionCampaign.updateMany({
        where: {
          status: {
            in: [PromotionCampaignStatus.APPROVED, PromotionCampaignStatus.SCHEDULED],
          },
          startsAt: { lte: now },
          endsAt: { gt: now },
        },
        data: { status: PromotionCampaignStatus.ACTIVE },
      });

      await tx.promotionCampaign.updateMany({
        where: {
          status: {
            in: [
              PromotionCampaignStatus.APPROVED,
              PromotionCampaignStatus.SCHEDULED,
              PromotionCampaignStatus.ACTIVE,
              PromotionCampaignStatus.PAUSED,
            ],
          },
          endsAt: { lte: now },
        },
        data: { status: PromotionCampaignStatus.EXPIRED },
      });

      return { expiredCount };
    });
  }
}
