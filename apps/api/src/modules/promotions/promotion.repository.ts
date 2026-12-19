import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  OrderStatus,
  OrderStatusActorType,
  Prisma,
  PromotionAuditEventType,
  PromotionCampaignStatus,
  PromotionUsageStatus,
} from '../../generated/prisma/client';
import type {
  BogoDefinition,
  BundleDefinition,
  CouponEvaluationInput,
  PromotionCampaignInput,
  QuantitySlabDefinition,
} from './promotion-engine.service';

const ACTIVE_USAGE_STATUSES: PromotionUsageStatus[] = [
  PromotionUsageStatus.RESERVED,
  PromotionUsageStatus.CONSUMED,
];

@Injectable()
export class PromotionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction((tx) => fn(tx), {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
  }

  async lockCampaignForUpdate(campaignId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT id FROM promotion_campaigns WHERE id = ${campaignId}::uuid FOR UPDATE`;
  }

  async lockCouponForUpdate(couponId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT id FROM coupons WHERE id = ${couponId}::uuid FOR UPDATE`;
  }

  async lockOrderForUpdate(orderId: string, tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT id FROM customer_orders WHERE id = ${orderId}::uuid FOR UPDATE`;
  }

  async isCustomerFirstOrderEligible(
    customerId: string,
    policy: string | null | undefined,
    tx?: Prisma.TransactionClient,
  ): Promise<boolean> {
    const db = tx ?? this.prisma;
    const blockingStatuses: OrderStatus[] =
      policy === 'NO_NON_CANCELLED_ORDERS'
        ? [
            OrderStatus.PENDING_PAYMENT,
            OrderStatus.CONFIRMED,
            OrderStatus.PROCESSING,
            OrderStatus.PACKED,
            OrderStatus.READY_FOR_PICKUP,
            OrderStatus.DISPATCHED,
            OrderStatus.DELIVERED,
            OrderStatus.COMPLETED,
          ]
        : [
            OrderStatus.CONFIRMED,
            OrderStatus.PROCESSING,
            OrderStatus.PACKED,
            OrderStatus.READY_FOR_PICKUP,
            OrderStatus.DISPATCHED,
            OrderStatus.DELIVERED,
            OrderStatus.COMPLETED,
          ];

    const existingCount = await db.customerOrder.count({
      where: {
        customerId,
        orderStatus: { in: blockingStatuses },
      },
    });
    return existingCount === 0;
  }

  async getSellableStockByVariantIds(
    variantIds: string[],
    now: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (variantIds.length === 0) return result;

    const db = tx ?? this.prisma;
    const todayDateOnly = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );

    const rows = await db.$queryRaw<Array<{ product_variant_id: string; available_qty: bigint }>>`
      SELECT ibal.product_variant_id,
             COALESCE(SUM(GREATEST(0, ibal.on_hand_quantity - ibal.reserved_quantity)), 0)::bigint AS available_qty
      FROM inventory_balances ibal
      INNER JOIN inventory_batches ibat ON ibat.id = ibal.inventory_batch_id
      INNER JOIN warehouses wh ON wh.id = ibal.warehouse_id
      WHERE ibal.product_variant_id = ANY(${variantIds}::uuid[])
        AND wh.status = 'ACTIVE'
        AND ibat.batch_status = 'RELEASED'
        AND ibat.inspection_status IN ('PASSED', 'PARTIALLY_PASSED')
        AND (ibat.expiry_date IS NULL OR ibat.expiry_date >= ${todayDateOnly}::date)
      GROUP BY ibal.product_variant_id
    `;

    for (const row of rows) {
      result.set(row.product_variant_id, Number(row.available_qty));
    }

    return result;
  }

  async loadActiveAutomaticCampaigns(
    now: Date,
    customerId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<PromotionCampaignInput[]> {
    const db = tx ?? this.prisma;
    const campaigns = await db.promotionCampaign.findMany({
      where: {
        isAutomatic: true,
        approvalStatus: ApprovalStatus.APPROVED,
        status: {
          in: [
            PromotionCampaignStatus.APPROVED,
            PromotionCampaignStatus.SCHEDULED,
            PromotionCampaignStatus.ACTIVE,
          ],
        },
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      include: {
        rules: {
          where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
          orderBy: { priority: 'asc' },
        },
      },
      orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    });

    const mapped: PromotionCampaignInput[] = [];
    for (const c of campaigns) {
      const [globalCount, customerCount, budgetAgg] = await Promise.all([
        c.globalUsageLimit !== null
          ? db.promotionUsage.count({
              where: { campaignId: c.id, usageStatus: { in: ACTIVE_USAGE_STATUSES } },
            })
          : Promise.resolve(0),
        c.perCustomerUsageLimit !== null
          ? db.promotionUsage.count({
              where: { campaignId: c.id, customerId, usageStatus: { in: ACTIVE_USAGE_STATUSES } },
            })
          : Promise.resolve(0),
        c.maxTotalDiscountBudgetPaise !== null
          ? db.promotionUsage.aggregate({
              where: { campaignId: c.id, usageStatus: { in: ACTIVE_USAGE_STATUSES } },
              _sum: { discountAmountPaise: true },
            })
          : Promise.resolve({ _sum: { discountAmountPaise: 0 } }),
      ]);

      mapped.push({
        id: c.id,
        campaignCode: c.campaignCode,
        name: c.name,
        customerDescription: c.customerDescription,
        campaignType: c.campaignType,
        status: c.status,
        approvalStatus: c.approvalStatus,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        customerEligibility: c.customerEligibility,
        priority: c.priority,
        stackingPolicy: c.stackingPolicy,
        stackingGroup: c.stackingGroup,
        allowWholesaleStacking: c.allowWholesaleStacking,
        isAutomatic: c.isAutomatic,
        isCustomerVisible: c.isCustomerVisible,
        globalUsageLimit: c.globalUsageLimit,
        perCustomerUsageLimit: c.perCustomerUsageLimit,
        maxTotalDiscountBudgetPaise: c.maxTotalDiscountBudgetPaise,
        totalBudgetConsumedPaise: budgetAgg._sum.discountAmountPaise ?? 0,
        globalUsedCount: globalCount,
        customerUsedCount: customerCount,
        rules: c.rules.map((r) => ({
          id: r.id,
          campaignId: r.campaignId,
          ruleName: r.ruleName,
          ruleType: r.ruleType,
          discountValueType: r.discountValueType,
          discountBps: r.discountBps,
          discountAmountPaise: r.discountAmountPaise,
          maxDiscountAmountPaise: r.maxDiscountAmountPaise,
          minOrderValuePaise: r.minOrderValuePaise,
          minOrderQuantity: r.minOrderQuantity,
          maxOrderQuantity: r.maxOrderQuantity,
          customerEligibility: r.customerEligibility,
          applicableProductIds: r.applicableProductIds,
          applicableVariantIds: r.applicableVariantIds,
          applicableCategoryIds: r.applicableCategoryIds,
          excludedProductIds: r.excludedProductIds,
          excludedVariantIds: r.excludedVariantIds,
          businessPricingTierId: r.businessPricingTierId,
          firstOrderOnly: r.firstOrderOnly,
          firstOrderPolicy: r.firstOrderPolicy,
          customerSegments: r.customerSegments,
          quantitySlabs: (r.quantitySlabs as QuantitySlabDefinition[] | null) ?? null,
          bundleDefinition: (r.bundleDefinition as BundleDefinition | null) ?? null,
          bogoDefinition: (r.bogoDefinition as BogoDefinition | null) ?? null,
          isActive: r.isActive,
          approvalStatus: r.approvalStatus,
          priority: r.priority,
        })),
      });
    }

    return mapped;
  }

  async findCouponForEvaluation(
    rawCode: string,
    customerId: string,
    businessProfileId: string | null,
    tx?: Prisma.TransactionClient,
  ): Promise<CouponEvaluationInput | null> {
    const db = tx ?? this.prisma;
    const trimmed = rawCode.trim();
    if (!trimmed) return null;

    const coupon = await db.coupon.findFirst({
      where: {
        OR: [{ code: trimmed.toUpperCase() }, { code: trimmed }],
      },
      include: {
        campaign: {
          include: {
            rules: {
              where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
              orderBy: { priority: 'asc' },
            },
          },
        },
      },
    });
    if (!coupon) return null;
    if (coupon.caseSensitive && coupon.code !== trimmed) {
      return null;
    }

    const [
      globalUsedCount,
      customerUsedCount,
      businessUsedCount,
      campGlobalUsed,
      campCustomerUsed,
      campBudgetAgg,
    ] = await Promise.all([
      db.promotionUsage.count({
        where: { couponId: coupon.id, usageStatus: { in: ACTIVE_USAGE_STATUSES } },
      }),
      db.promotionUsage.count({
        where: {
          couponId: coupon.id,
          customerId,
          usageStatus: { in: ACTIVE_USAGE_STATUSES },
        },
      }),
      businessProfileId
        ? db.promotionUsage.count({
            where: {
              couponId: coupon.id,
              businessProfileId,
              usageStatus: { in: ACTIVE_USAGE_STATUSES },
            },
          })
        : Promise.resolve(0),
      coupon.campaign.globalUsageLimit !== null
        ? db.promotionUsage.count({
            where: { campaignId: coupon.campaignId, usageStatus: { in: ACTIVE_USAGE_STATUSES } },
          })
        : Promise.resolve(0),
      coupon.campaign.perCustomerUsageLimit !== null
        ? db.promotionUsage.count({
            where: {
              campaignId: coupon.campaignId,
              customerId,
              usageStatus: { in: ACTIVE_USAGE_STATUSES },
            },
          })
        : Promise.resolve(0),
      coupon.campaign.maxTotalDiscountBudgetPaise !== null
        ? db.promotionUsage.aggregate({
            where: { campaignId: coupon.campaignId, usageStatus: { in: ACTIVE_USAGE_STATUSES } },
            _sum: { discountAmountPaise: true },
          })
        : Promise.resolve({ _sum: { discountAmountPaise: 0 } }),
    ]);

    return {
      id: coupon.id,
      code: coupon.code,
      description: coupon.description,
      campaignId: coupon.campaignId,
      couponType: coupon.couponType,
      discountValueType: coupon.discountValueType,
      discountBps: coupon.discountBps,
      discountAmountPaise: coupon.discountAmountPaise,
      minOrderValuePaise: coupon.minOrderValuePaise,
      maxDiscountAmountPaise: coupon.maxDiscountAmountPaise,
      globalUsageLimit: coupon.globalUsageLimit,
      perCustomerUsageLimit: coupon.perCustomerUsageLimit,
      businessSpecificLimit: coupon.businessSpecificLimit,
      startsAt: coupon.startsAt,
      endsAt: coupon.endsAt,
      isActive: coupon.isActive,
      status: coupon.status,
      approvalStatus: coupon.approvalStatus,
      globalUsedCount,
      customerUsedCount,
      businessUsedCount,
      campaign: {
        id: coupon.campaign.id,
        campaignCode: coupon.campaign.campaignCode,
        name: coupon.campaign.name,
        customerDescription: coupon.campaign.customerDescription,
        campaignType: coupon.campaign.campaignType,
        status: coupon.campaign.status,
        approvalStatus: coupon.campaign.approvalStatus,
        startsAt: coupon.campaign.startsAt,
        endsAt: coupon.campaign.endsAt,
        customerEligibility: coupon.campaign.customerEligibility,
        priority: coupon.campaign.priority,
        stackingPolicy: coupon.campaign.stackingPolicy,
        stackingGroup: coupon.campaign.stackingGroup,
        allowWholesaleStacking: coupon.campaign.allowWholesaleStacking,
        isAutomatic: coupon.campaign.isAutomatic,
        isCustomerVisible: coupon.campaign.isCustomerVisible,
        globalUsageLimit: coupon.campaign.globalUsageLimit,
        perCustomerUsageLimit: coupon.campaign.perCustomerUsageLimit,
        maxTotalDiscountBudgetPaise: coupon.campaign.maxTotalDiscountBudgetPaise,
        totalBudgetConsumedPaise: campBudgetAgg._sum.discountAmountPaise ?? 0,
        globalUsedCount: campGlobalUsed,
        customerUsedCount: campCustomerUsed,
        rules: coupon.campaign.rules.map((r) => ({
          id: r.id,
          campaignId: r.campaignId,
          ruleName: r.ruleName,
          ruleType: r.ruleType,
          discountValueType: r.discountValueType,
          discountBps: r.discountBps,
          discountAmountPaise: r.discountAmountPaise,
          maxDiscountAmountPaise: r.maxDiscountAmountPaise,
          minOrderValuePaise: r.minOrderValuePaise,
          minOrderQuantity: r.minOrderQuantity,
          maxOrderQuantity: r.maxOrderQuantity,
          customerEligibility: r.customerEligibility,
          applicableProductIds: r.applicableProductIds,
          applicableVariantIds: r.applicableVariantIds,
          applicableCategoryIds: r.applicableCategoryIds,
          excludedProductIds: r.excludedProductIds,
          excludedVariantIds: r.excludedVariantIds,
          businessPricingTierId: r.businessPricingTierId,
          firstOrderOnly: r.firstOrderOnly,
          firstOrderPolicy: r.firstOrderPolicy,
          customerSegments: r.customerSegments,
          quantitySlabs: (r.quantitySlabs as QuantitySlabDefinition[] | null) ?? null,
          bundleDefinition: (r.bundleDefinition as BundleDefinition | null) ?? null,
          bogoDefinition: (r.bogoDefinition as BogoDefinition | null) ?? null,
          isActive: r.isActive,
          approvalStatus: r.approvalStatus,
          priority: r.priority,
        })),
      },
    };
  }

  async recordUsageHistory(
    params: {
      usageId: string;
      previousStatus: PromotionUsageStatus | null;
      newStatus: PromotionUsageStatus;
      actorType: OrderStatusActorType;
      actorUserId?: string | null;
      reason?: string | null;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    await db.promotionUsageHistory.create({
      data: {
        usageId: params.usageId,
        previousStatus: params.previousStatus,
        newStatus: params.newStatus,
        actorType: params.actorType,
        actorUserId: params.actorUserId ?? null,
        reason: params.reason ?? null,
      },
    });
  }

  async recordApprovalHistory(
    params: {
      campaignId?: string | null;
      couponId?: string | null;
      proposedChangeSummary: string;
      previousConfig?: Prisma.InputJsonValue | null;
      newConfig: Prisma.InputJsonValue;
      decision: ApprovalStatus;
      reason?: string | null;
      proposedByUserId: string;
      decidedByUserId: string;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    await db.promotionApprovalHistory.create({
      data: {
        campaignId: params.campaignId ?? null,
        couponId: params.couponId ?? null,
        proposedChangeSummary: params.proposedChangeSummary,
        previousConfig: params.previousConfig ?? undefined,
        newConfig: params.newConfig,
        decision: params.decision,
        reason: params.reason ?? null,
        proposedByUserId: params.proposedByUserId,
        decidedByUserId: params.decidedByUserId,
      },
    });
  }

  async recordAuditEvent(
    params: {
      campaignId?: string | null;
      couponId?: string | null;
      usageId?: string | null;
      orderId?: string | null;
      eventType: PromotionAuditEventType;
      actorType: OrderStatusActorType;
      actorUserId?: string | null;
      reason?: string | null;
      correlationId?: string | null;
      metadata?: Prisma.InputJsonValue;
    },
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    await db.promotionAuditEvent.create({
      data: {
        campaignId: params.campaignId ?? null,
        couponId: params.couponId ?? null,
        usageId: params.usageId ?? null,
        orderId: params.orderId ?? null,
        eventType: params.eventType,
        actorType: params.actorType,
        actorUserId: params.actorUserId ?? null,
        reason: params.reason ?? null,
        correlationId: params.correlationId ?? null,
        metadata: params.metadata ?? undefined,
      },
    });
  }
}
