import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  CouponStatus,
  OrderChannel,
  OrderStatusActorType,
  Prisma,
  PromotionAuditEventType,
  PromotionCampaignStatus,
  PromotionUsageStatus,
} from '../../generated/prisma/client';
import { PROMOTION_ERROR_CODES, PromotionException } from './promotion-errors';
import {
  PROMOTIONS_ANALYTICS_READ_PERMISSION,
  PROMOTIONS_APPROVE_PERMISSION,
  PROMOTIONS_MANAGE_PERMISSION,
  PROMOTIONS_PAUSE_PERMISSION,
  PROMOTIONS_READ_PERMISSION,
  PROMOTIONS_USAGE_READ_PERMISSION,
  PromotionAccessPolicy,
} from './promotion-access.policy';
import { PromotionEngineService } from './promotion-engine.service';
import { PromotionLifecycleService } from './promotion-lifecycle.service';
import { PromotionNotificationService } from './promotion-notification.service';
import { PromotionRepository } from './promotion.repository';
import type {
  CreateCouponDto,
  CreatePromotionCampaignDto,
  ListAdminCampaignsQueryDto,
  ListAdminCouponsQueryDto,
  ListPromotionUsageQueryDto,
  PromotionDecisionDto,
  PromotionRequiredReasonDto,
  UpdateCouponDto,
  UpdatePromotionCampaignDto,
} from './dto/promotion.dto';

@Injectable()
export class PromotionAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: PromotionRepository,
    private readonly accessPolicy: PromotionAccessPolicy,
    private readonly lifecycleService: PromotionLifecycleService,
    private readonly engine: PromotionEngineService,
    private readonly notificationService: PromotionNotificationService,
  ) {}

  // =========================================================================
  // Campaign CRUD & Approval Lifecycle
  // =========================================================================

  async createCampaign(
    actor: AuthenticatedActor,
    dto: CreatePromotionCampaignDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_MANAGE_PERMISSION,
      'You do not have permission to create promotion campaigns',
    );

    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw new PromotionException(
        HttpStatus.BAD_REQUEST,
        PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
        'endsAt must be strictly after startsAt',
      );
    }

    if (dto.rules) {
      for (const r of dto.rules) {
        if (r.quantitySlabs?.length) {
          this.engine.validateQuantitySlabs(
            r.quantitySlabs.map((s) => ({ ...s, maxQuantity: s.maxQuantity ?? null })),
          );
        }
      }
    }

    const campaignCode = dto.campaignCode.trim().toUpperCase();
    const existing = await this.prisma.promotionCampaign.findUnique({ where: { campaignCode } });
    if (existing) {
      throw new PromotionException(
        HttpStatus.CONFLICT,
        PROMOTION_ERROR_CODES.PROMOTION_USAGE_CONFLICT,
        `Campaign code ${campaignCode} already exists`,
      );
    }

    return this.repository.runInTransaction(async (tx) => {
      const campaign = await tx.promotionCampaign.create({
        data: {
          campaignCode,
          name: dto.name.trim(),
          internalDescription: dto.internalDescription?.trim() || null,
          customerDescription: dto.customerDescription.trim(),
          campaignType: dto.campaignType,
          status: PromotionCampaignStatus.DRAFT,
          approvalStatus: ApprovalStatus.PENDING,
          startsAt,
          endsAt,
          customerEligibility: dto.customerEligibility ?? 'B2C',
          applicableLanguages: dto.applicableLanguages ?? ['ENGLISH'],
          priority: dto.priority ?? 100,
          stackingPolicy: dto.stackingPolicy ?? 'EXCLUSIVE',
          stackingGroup: dto.stackingGroup?.trim() || null,
          allowWholesaleStacking: dto.allowWholesaleStacking ?? false,
          isAutomatic: dto.isAutomatic ?? false,
          isCustomerVisible: dto.isCustomerVisible ?? true,
          globalUsageLimit: dto.globalUsageLimit ?? null,
          perCustomerUsageLimit: dto.perCustomerUsageLimit ?? null,
          maxTotalDiscountBudgetPaise: dto.maxTotalDiscountBudgetPaise ?? null,
          createdByUserId: actor.userId,
          rules: dto.rules?.length
            ? {
                create: dto.rules.map((r) => ({
                  ruleName: r.ruleName.trim(),
                  ruleType: r.ruleType,
                  discountValueType: r.discountValueType,
                  discountBps: r.discountBps ?? null,
                  discountAmountPaise: r.discountAmountPaise ?? null,
                  maxDiscountAmountPaise: r.maxDiscountAmountPaise ?? null,
                  minOrderValuePaise: r.minOrderValuePaise ?? null,
                  minOrderQuantity: r.minOrderQuantity ?? null,
                  maxOrderQuantity: r.maxOrderQuantity ?? null,
                  customerEligibility: r.customerEligibility ?? dto.customerEligibility ?? 'B2C',
                  applicableProductIds: r.applicableProductIds ?? [],
                  applicableVariantIds: r.applicableVariantIds ?? [],
                  applicableCategoryIds: r.applicableCategoryIds ?? [],
                  excludedProductIds: r.excludedProductIds ?? [],
                  excludedVariantIds: r.excludedVariantIds ?? [],
                  businessPricingTierId: r.businessPricingTierId ?? null,
                  firstOrderOnly: r.firstOrderOnly ?? false,
                  firstOrderPolicy: r.firstOrderPolicy ?? null,
                  customerSegments: r.customerSegments ?? [],
                  quantitySlabs: r.quantitySlabs
                    ? (r.quantitySlabs as unknown as Prisma.InputJsonValue)
                    : Prisma.JsonNull,
                  bundleDefinition: r.bundleDefinition
                    ? (r.bundleDefinition as unknown as Prisma.InputJsonValue)
                    : Prisma.JsonNull,
                  bogoDefinition: r.bogoDefinition
                    ? (r.bogoDefinition as unknown as Prisma.InputJsonValue)
                    : Prisma.JsonNull,
                  priority: r.priority ?? 100,
                  approvalStatus: ApprovalStatus.PENDING,
                  isActive: true,
                })),
              }
            : undefined,
        },
        include: { rules: true, coupons: true },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: campaign.id,
          eventType: PromotionAuditEventType.CAMPAIGN_CREATED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          correlationId,
          metadata: { campaignCode: campaign.campaignCode, campaignType: campaign.campaignType },
        },
        tx,
      );

      return campaign;
    });
  }

  async listCampaigns(actor: AuthenticatedActor, query: ListAdminCampaignsQueryDto) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_READ_PERMISSION,
      'You do not have permission to view promotion campaigns',
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.PromotionCampaignWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.customerEligibility ? { customerEligibility: query.customerEligibility } : {}),
      ...(query.productId
        ? { rules: { some: { applicableProductIds: { has: query.productId } } } }
        : {}),
      ...(query.categoryId
        ? { rules: { some: { applicableCategoryIds: { has: query.categoryId } } } }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.promotionCampaign.count({ where }),
      this.prisma.promotionCampaign.findMany({
        where,
        include: { rules: true, coupons: true },
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return { items, total, page, limit };
  }

  async getCampaignById(actor: AuthenticatedActor, campaignId: string) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_READ_PERMISSION,
      'You do not have permission to view promotion campaigns',
    );

    const campaign = await this.prisma.promotionCampaign.findUnique({
      where: { id: campaignId },
      include: {
        rules: true,
        coupons: true,
        approvalHistory: { orderBy: { recordedAt: 'desc' } },
      },
    });
    if (!campaign) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
        'Promotion campaign could not be found',
      );
    }
    return campaign;
  }

  async updateCampaign(
    actor: AuthenticatedActor,
    campaignId: string,
    dto: UpdatePromotionCampaignDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_MANAGE_PERMISSION,
      'You do not have permission to update promotion campaigns',
    );

    if (dto.rules) {
      for (const r of dto.rules) {
        if (r.quantitySlabs?.length) {
          this.engine.validateQuantitySlabs(
            r.quantitySlabs.map((s) => ({ ...s, maxQuantity: s.maxQuantity ?? null })),
          );
        }
      }
    }

    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCampaignForUpdate(campaignId, tx);
      const existing = await tx.promotionCampaign.findUnique({
        where: { id: campaignId },
        include: { rules: true },
      });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
          'Promotion campaign could not be found',
        );
      }

      const startsAt = dto.startsAt ? new Date(dto.startsAt) : existing.startsAt;
      const endsAt = dto.endsAt ? new Date(dto.endsAt) : existing.endsAt;
      if (endsAt.getTime() <= startsAt.getTime()) {
        throw new PromotionException(
          HttpStatus.BAD_REQUEST,
          PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
          'endsAt must be strictly after startsAt',
        );
      }

      if (dto.rules) {
        await tx.promotionRule.deleteMany({ where: { campaignId: existing.id } });
      }

      // Commercial edits return approved campaigns to PENDING_APPROVAL so MAIN_ADMIN reviews changes!
      const requiresReapproval =
        dto.rules !== undefined ||
        dto.startsAt !== undefined ||
        dto.endsAt !== undefined ||
        dto.stackingPolicy !== undefined ||
        dto.allowWholesaleStacking !== undefined;

      const updated = await tx.promotionCampaign.update({
        where: { id: existing.id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.internalDescription !== undefined
            ? { internalDescription: dto.internalDescription.trim() || null }
            : {}),
          ...(dto.customerDescription !== undefined
            ? { customerDescription: dto.customerDescription.trim() }
            : {}),
          startsAt,
          endsAt,
          ...(dto.customerEligibility !== undefined
            ? { customerEligibility: dto.customerEligibility }
            : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.stackingPolicy !== undefined ? { stackingPolicy: dto.stackingPolicy } : {}),
          ...(dto.stackingGroup !== undefined ? { stackingGroup: dto.stackingGroup } : {}),
          ...(dto.allowWholesaleStacking !== undefined
            ? { allowWholesaleStacking: dto.allowWholesaleStacking }
            : {}),
          ...(dto.isAutomatic !== undefined ? { isAutomatic: dto.isAutomatic } : {}),
          ...(dto.isCustomerVisible !== undefined
            ? { isCustomerVisible: dto.isCustomerVisible }
            : {}),
          ...(dto.globalUsageLimit !== undefined ? { globalUsageLimit: dto.globalUsageLimit } : {}),
          ...(dto.perCustomerUsageLimit !== undefined
            ? { perCustomerUsageLimit: dto.perCustomerUsageLimit }
            : {}),
          ...(requiresReapproval
            ? {
                approvalStatus: ApprovalStatus.PENDING,
                status: PromotionCampaignStatus.DRAFT,
              }
            : {}),
          ...(dto.rules
            ? {
                rules: {
                  create: dto.rules.map((r) => ({
                    ruleName: r.ruleName.trim(),
                    ruleType: r.ruleType,
                    discountValueType: r.discountValueType,
                    discountBps: r.discountBps ?? null,
                    discountAmountPaise: r.discountAmountPaise ?? null,
                    maxDiscountAmountPaise: r.maxDiscountAmountPaise ?? null,
                    minOrderValuePaise: r.minOrderValuePaise ?? null,
                    minOrderQuantity: r.minOrderQuantity ?? null,
                    maxOrderQuantity: r.maxOrderQuantity ?? null,
                    customerEligibility:
                      r.customerEligibility ??
                      dto.customerEligibility ??
                      existing.customerEligibility,
                    applicableProductIds: r.applicableProductIds ?? [],
                    applicableVariantIds: r.applicableVariantIds ?? [],
                    applicableCategoryIds: r.applicableCategoryIds ?? [],
                    excludedProductIds: r.excludedProductIds ?? [],
                    excludedVariantIds: r.excludedVariantIds ?? [],
                    businessPricingTierId: r.businessPricingTierId ?? null,
                    firstOrderOnly: r.firstOrderOnly ?? false,
                    firstOrderPolicy: r.firstOrderPolicy ?? null,
                    customerSegments: r.customerSegments ?? [],
                    quantitySlabs: r.quantitySlabs
                      ? (r.quantitySlabs as unknown as Prisma.InputJsonValue)
                      : Prisma.JsonNull,
                    bundleDefinition: r.bundleDefinition
                      ? (r.bundleDefinition as unknown as Prisma.InputJsonValue)
                      : Prisma.JsonNull,
                    bogoDefinition: r.bogoDefinition
                      ? (r.bogoDefinition as unknown as Prisma.InputJsonValue)
                      : Prisma.JsonNull,
                    priority: r.priority ?? 100,
                    approvalStatus: ApprovalStatus.PENDING,
                    isActive: true,
                  })),
                },
              }
            : {}),
        },
        include: { rules: true, coupons: true },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: updated.id,
          eventType: PromotionAuditEventType.CAMPAIGN_UPDATED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.changeReason?.trim() ?? null,
          correlationId,
        },
        tx,
      );

      return updated;
    });
  }

  async submitCampaign(actor: AuthenticatedActor, campaignId: string, correlationId?: string) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_MANAGE_PERMISSION,
      'You do not have permission to submit promotion campaigns for approval',
    );

    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCampaignForUpdate(campaignId, tx);
      const existing = await tx.promotionCampaign.findUnique({ where: { id: campaignId } });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
          'Promotion campaign could not be found',
        );
      }

      this.lifecycleService.assertValidCampaignTransition(
        existing.status,
        PromotionCampaignStatus.PENDING_APPROVAL,
      );

      const saved = await tx.promotionCampaign.update({
        where: { id: existing.id },
        data: {
          status: PromotionCampaignStatus.PENDING_APPROVAL,
          approvalStatus: ApprovalStatus.PENDING,
        },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: saved.id,
          eventType: PromotionAuditEventType.CAMPAIGN_SUBMITTED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          correlationId,
        },
        tx,
      );

      return saved;
    });
  }

  async approveCampaign(
    actor: AuthenticatedActor,
    campaignId: string,
    dto: PromotionDecisionDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      PROMOTIONS_APPROVE_PERMISSION,
      'Only MAIN_ADMIN may approve promotion campaigns',
    );

    const now = new Date();
    const approved = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCampaignForUpdate(campaignId, tx);
      const existing = await tx.promotionCampaign.findUnique({
        where: { id: campaignId },
        include: { rules: true },
      });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
          'Promotion campaign could not be found',
        );
      }

      if (existing.endsAt.getTime() <= now.getTime()) {
        throw new PromotionException(
          HttpStatus.CONFLICT,
          PROMOTION_ERROR_CODES.PROMOTION_EXPIRED,
          'Cannot approve an already-expired campaign',
        );
      }

      const targetStatus =
        existing.startsAt.getTime() <= now.getTime()
          ? PromotionCampaignStatus.ACTIVE
          : PromotionCampaignStatus.SCHEDULED;

      this.lifecycleService.assertValidCampaignTransition(existing.status, targetStatus);

      await tx.promotionRule.updateMany({
        where: { campaignId: existing.id, isActive: true },
        data: { approvalStatus: ApprovalStatus.APPROVED },
      });

      const saved = await tx.promotionCampaign.update({
        where: { id: existing.id },
        data: {
          status: targetStatus,
          approvalStatus: ApprovalStatus.APPROVED,
          approvedByUserId: actor.userId,
          approvedAt: now,
          rejectionReason: null,
        },
        include: { rules: true, coupons: true },
      });

      await this.repository.recordApprovalHistory(
        {
          campaignId: saved.id,
          proposedChangeSummary: `Campaign ${saved.campaignCode} approval`,
          previousConfig: { status: existing.status, approvalStatus: existing.approvalStatus },
          newConfig: { status: saved.status, approvalStatus: saved.approvalStatus },
          decision: ApprovalStatus.APPROVED,
          reason: dto.reason?.trim() || 'Approved by MAIN_ADMIN',
          proposedByUserId: existing.createdByUserId,
          decidedByUserId: actor.userId,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          campaignId: saved.id,
          eventType: PromotionAuditEventType.CAMPAIGN_APPROVED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason?.trim() || null,
          correlationId,
        },
        tx,
      );

      return saved;
    });

    if (approved.status === PromotionCampaignStatus.ACTIVE && approved.isCustomerVisible) {
      await this.notificationService.notifyConsentedMarketingCampaign({
        campaignId: approved.id,
        campaignName: approved.name,
        customerDescription: approved.customerDescription,
        applicableLanguages: approved.applicableLanguages,
        correlationId,
      });
    }

    return approved;
  }

  async rejectCampaign(
    actor: AuthenticatedActor,
    campaignId: string,
    dto: PromotionRequiredReasonDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      PROMOTIONS_APPROVE_PERMISSION,
      'Only MAIN_ADMIN may reject promotion campaigns',
    );

    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCampaignForUpdate(campaignId, tx);
      const existing = await tx.promotionCampaign.findUnique({ where: { id: campaignId } });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
          'Promotion campaign could not be found',
        );
      }

      this.lifecycleService.assertValidCampaignTransition(
        existing.status,
        PromotionCampaignStatus.REJECTED,
      );

      await tx.promotionRule.updateMany({
        where: { campaignId: existing.id },
        data: { approvalStatus: ApprovalStatus.REJECTED },
      });

      const saved = await tx.promotionCampaign.update({
        where: { id: existing.id },
        data: {
          status: PromotionCampaignStatus.REJECTED,
          approvalStatus: ApprovalStatus.REJECTED,
          rejectionReason: dto.reason.trim(),
        },
      });

      await this.repository.recordApprovalHistory(
        {
          campaignId: saved.id,
          proposedChangeSummary: `Campaign ${saved.campaignCode} rejection`,
          previousConfig: { status: existing.status },
          newConfig: { status: saved.status },
          decision: ApprovalStatus.REJECTED,
          reason: dto.reason.trim(),
          proposedByUserId: existing.createdByUserId,
          decidedByUserId: actor.userId,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          campaignId: saved.id,
          eventType: PromotionAuditEventType.CAMPAIGN_REJECTED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
        },
        tx,
      );

      return saved;
    });
  }

  async pauseCampaign(
    actor: AuthenticatedActor,
    campaignId: string,
    dto: PromotionRequiredReasonDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_PAUSE_PERMISSION,
      'You do not have permission to pause promotion campaigns',
    );

    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCampaignForUpdate(campaignId, tx);
      const existing = await tx.promotionCampaign.findUnique({ where: { id: campaignId } });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
          'Promotion campaign could not be found',
        );
      }

      this.lifecycleService.assertValidCampaignTransition(
        existing.status,
        PromotionCampaignStatus.PAUSED,
      );

      const saved = await tx.promotionCampaign.update({
        where: { id: existing.id },
        data: {
          status: PromotionCampaignStatus.PAUSED,
          pauseReason: dto.reason.trim(),
        },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: saved.id,
          eventType: PromotionAuditEventType.CAMPAIGN_PAUSED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
        },
        tx,
      );

      return saved;
    });
  }

  async cancelCampaign(
    actor: AuthenticatedActor,
    campaignId: string,
    dto: PromotionRequiredReasonDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_PAUSE_PERMISSION,
      'You do not have permission to cancel promotion campaigns',
    );

    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCampaignForUpdate(campaignId, tx);
      const existing = await tx.promotionCampaign.findUnique({ where: { id: campaignId } });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
          'Promotion campaign could not be found',
        );
      }

      this.lifecycleService.assertValidCampaignTransition(
        existing.status,
        PromotionCampaignStatus.CANCELLED,
      );

      await tx.coupon.updateMany({
        where: { campaignId: existing.id },
        data: { isActive: false, status: CouponStatus.REVOKED },
      });

      const saved = await tx.promotionCampaign.update({
        where: { id: existing.id },
        data: {
          status: PromotionCampaignStatus.CANCELLED,
          cancelledReason: dto.reason.trim(),
        },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: saved.id,
          eventType: PromotionAuditEventType.CAMPAIGN_CANCELLED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
        },
        tx,
      );

      return saved;
    });
  }

  // =========================================================================
  // Coupon CRUD & Approval Lifecycle
  // =========================================================================

  async createCoupon(actor: AuthenticatedActor, dto: CreateCouponDto, correlationId?: string) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_MANAGE_PERMISSION,
      'You do not have permission to create coupons',
    );

    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt.getTime() <= startsAt.getTime()) {
      throw new PromotionException(
        HttpStatus.BAD_REQUEST,
        PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
        'Coupon endsAt must be after startsAt',
      );
    }

    const normalizedCode = this.engine.normalizeCouponCode(dto.code, dto.caseSensitive ?? false);
    const [campaign, existingCode] = await Promise.all([
      this.prisma.promotionCampaign.findUnique({ where: { id: dto.campaignId } }),
      this.prisma.coupon.findUnique({ where: { code: normalizedCode } }),
    ]);

    if (!campaign) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
        'Parent promotion campaign could not be found',
      );
    }
    if (existingCode) {
      throw new PromotionException(
        HttpStatus.CONFLICT,
        PROMOTION_ERROR_CODES.PROMOTION_USAGE_CONFLICT,
        `Coupon code ${normalizedCode} already exists`,
      );
    }

    return this.repository.runInTransaction(async (tx) => {
      const coupon = await tx.coupon.create({
        data: {
          code: normalizedCode,
          description: dto.description?.trim() || null,
          campaignId: campaign.id,
          couponType: dto.couponType,
          discountValueType: dto.discountValueType,
          discountBps: dto.discountBps ?? null,
          discountAmountPaise: dto.discountAmountPaise ?? null,
          minOrderValuePaise: dto.minOrderValuePaise ?? null,
          maxDiscountAmountPaise: dto.maxDiscountAmountPaise ?? null,
          globalUsageLimit: dto.globalUsageLimit ?? null,
          perCustomerUsageLimit: dto.perCustomerUsageLimit ?? null,
          businessSpecificLimit: dto.businessSpecificLimit ?? null,
          startsAt,
          endsAt,
          isActive: false,
          status: CouponStatus.PENDING_APPROVAL,
          approvalStatus: ApprovalStatus.PENDING,
          caseSensitive: dto.caseSensitive ?? false,
          createdByUserId: actor.userId,
        },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: campaign.id,
          couponId: coupon.id,
          eventType: PromotionAuditEventType.COUPON_CREATED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          correlationId,
          metadata: { code: coupon.code, couponType: coupon.couponType },
        },
        tx,
      );

      return coupon;
    });
  }

  async listCoupons(actor: AuthenticatedActor, query: ListAdminCouponsQueryDto) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_READ_PERMISSION,
      'You do not have permission to view coupons',
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.CouponWhereInput = {
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.status ? { status: query.status as CouponStatus } : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.coupon.count({ where }),
      this.prisma.coupon.findMany({
        where,
        include: { campaign: { select: { id: true, name: true, status: true } } },
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return { items, total, page, limit };
  }

  async getCouponById(actor: AuthenticatedActor, couponId: string) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_READ_PERMISSION,
      'You do not have permission to view coupons',
    );

    const coupon = await this.prisma.coupon.findUnique({
      where: { id: couponId },
      include: {
        campaign: true,
        approvalHistory: { orderBy: { recordedAt: 'desc' } },
      },
    });
    if (!coupon) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.COUPON_NOT_FOUND,
        'Coupon could not be found',
      );
    }
    return coupon;
  }

  async updateCoupon(
    actor: AuthenticatedActor,
    couponId: string,
    dto: UpdateCouponDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_MANAGE_PERMISSION,
      'You do not have permission to update coupons',
    );

    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCouponForUpdate(couponId, tx);
      const existing = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.COUPON_NOT_FOUND,
          'Coupon could not be found',
        );
      }

      const startsAt = dto.startsAt ? new Date(dto.startsAt) : existing.startsAt;
      const endsAt = dto.endsAt ? new Date(dto.endsAt) : existing.endsAt;
      if (endsAt.getTime() <= startsAt.getTime()) {
        throw new PromotionException(
          HttpStatus.BAD_REQUEST,
          PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
          'endsAt must be after startsAt',
        );
      }

      const commercialChange =
        dto.discountBps !== undefined ||
        dto.discountAmountPaise !== undefined ||
        dto.maxDiscountAmountPaise !== undefined ||
        dto.minOrderValuePaise !== undefined ||
        dto.globalUsageLimit !== undefined ||
        dto.perCustomerUsageLimit !== undefined;

      const updated = await tx.coupon.update({
        where: { id: existing.id },
        data: {
          ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
          ...(dto.discountBps !== undefined ? { discountBps: dto.discountBps } : {}),
          ...(dto.discountAmountPaise !== undefined
            ? { discountAmountPaise: dto.discountAmountPaise }
            : {}),
          ...(dto.minOrderValuePaise !== undefined
            ? { minOrderValuePaise: dto.minOrderValuePaise }
            : {}),
          ...(dto.maxDiscountAmountPaise !== undefined
            ? { maxDiscountAmountPaise: dto.maxDiscountAmountPaise }
            : {}),
          ...(dto.globalUsageLimit !== undefined ? { globalUsageLimit: dto.globalUsageLimit } : {}),
          ...(dto.perCustomerUsageLimit !== undefined
            ? { perCustomerUsageLimit: dto.perCustomerUsageLimit }
            : {}),
          startsAt,
          endsAt,
          ...(commercialChange
            ? {
                approvalStatus: ApprovalStatus.PENDING,
                status: CouponStatus.PENDING_APPROVAL,
                isActive: false,
              }
            : {}),
        },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: updated.campaignId,
          couponId: updated.id,
          eventType: PromotionAuditEventType.COUPON_UPDATED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.changeReason?.trim() ?? null,
          correlationId,
        },
        tx,
      );

      return updated;
    });
  }

  async approveCoupon(
    actor: AuthenticatedActor,
    couponId: string,
    dto: PromotionDecisionDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      PROMOTIONS_APPROVE_PERMISSION,
      'Only MAIN_ADMIN may approve coupons',
    );

    const now = new Date();
    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCouponForUpdate(couponId, tx);
      const existing = await tx.coupon.findUnique({
        where: { id: couponId },
        include: { campaign: true },
      });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.COUPON_NOT_FOUND,
          'Coupon could not be found',
        );
      }

      if (existing.campaign.approvalStatus !== ApprovalStatus.APPROVED) {
        throw new PromotionException(
          HttpStatus.CONFLICT,
          PROMOTION_ERROR_CODES.PROMOTION_NOT_APPROVED,
          'Parent campaign must be approved before approving the coupon',
        );
      }

      this.lifecycleService.assertValidCouponTransition(existing.status, CouponStatus.ACTIVE);

      const saved = await tx.coupon.update({
        where: { id: existing.id },
        data: {
          status: CouponStatus.ACTIVE,
          approvalStatus: ApprovalStatus.APPROVED,
          isActive: true,
          approvedByUserId: actor.userId,
          approvedAt: now,
          rejectionReason: null,
        },
      });

      await this.repository.recordApprovalHistory(
        {
          campaignId: saved.campaignId,
          couponId: saved.id,
          proposedChangeSummary: `Coupon ${saved.code} approval`,
          previousConfig: { status: existing.status, isActive: existing.isActive },
          newConfig: { status: saved.status, isActive: saved.isActive },
          decision: ApprovalStatus.APPROVED,
          reason: dto.reason?.trim() || 'Approved by MAIN_ADMIN',
          proposedByUserId: existing.createdByUserId,
          decidedByUserId: actor.userId,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          campaignId: saved.campaignId,
          couponId: saved.id,
          eventType: PromotionAuditEventType.COUPON_APPROVED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason?.trim() || null,
          correlationId,
        },
        tx,
      );

      return saved;
    });
  }

  async pauseCoupon(
    actor: AuthenticatedActor,
    couponId: string,
    dto: PromotionRequiredReasonDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_PAUSE_PERMISSION,
      'You do not have permission to pause coupons',
    );

    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCouponForUpdate(couponId, tx);
      const existing = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.COUPON_NOT_FOUND,
          'Coupon could not be found',
        );
      }

      this.lifecycleService.assertValidCouponTransition(existing.status, CouponStatus.PAUSED);

      const saved = await tx.coupon.update({
        where: { id: existing.id },
        data: {
          status: CouponStatus.PAUSED,
          isActive: false,
          pauseReason: dto.reason.trim(),
        },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: saved.campaignId,
          couponId: saved.id,
          eventType: PromotionAuditEventType.COUPON_PAUSED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
        },
        tx,
      );

      return saved;
    });
  }

  async revokeCoupon(
    actor: AuthenticatedActor,
    couponId: string,
    dto: PromotionRequiredReasonDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_PAUSE_PERMISSION,
      'You do not have permission to revoke coupons',
    );

    return this.repository.runInTransaction(async (tx) => {
      await this.repository.lockCouponForUpdate(couponId, tx);
      const existing = await tx.coupon.findUnique({ where: { id: couponId } });
      if (!existing) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.COUPON_NOT_FOUND,
          'Coupon could not be found',
        );
      }

      this.lifecycleService.assertValidCouponTransition(existing.status, CouponStatus.REVOKED);

      const saved = await tx.coupon.update({
        where: { id: existing.id },
        data: {
          status: CouponStatus.REVOKED,
          isActive: false,
          revokedReason: dto.reason.trim(),
        },
      });

      await this.repository.recordAuditEvent(
        {
          campaignId: saved.campaignId,
          couponId: saved.id,
          eventType: PromotionAuditEventType.COUPON_REVOKED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
        },
        tx,
      );

      return saved;
    });
  }

  // =========================================================================
  // Usage, Analytics & History
  // =========================================================================

  async listUsages(actor: AuthenticatedActor, query: ListPromotionUsageQueryDto) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_USAGE_READ_PERMISSION,
      'You do not have permission to inspect promotion usage records',
    );

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.PromotionUsageWhereInput = {
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.couponId ? { couponId: query.couponId } : {}),
      ...(query.usageStatus ? { usageStatus: query.usageStatus } : {}),
      ...(query.customerEligibility
        ? {
            order: {
              orderChannel:
                query.customerEligibility === 'B2B' ? OrderChannel.B2B : OrderChannel.B2C,
            },
          }
        : {}),
      ...(query.fromDate || query.toDate
        ? {
            createdAt: {
              ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
              ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
            },
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.promotionUsage.count({ where }),
      this.prisma.promotionUsage.findMany({
        where,
        include: {
          campaign: { select: { id: true, campaignCode: true, name: true } },
          coupon: { select: { id: true, code: true } },
          order: {
            select: { id: true, orderNumber: true, orderChannel: true, totalPayablePaise: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return { items, total, page, limit };
  }

  async getAnalytics(actor: AuthenticatedActor, query: ListPromotionUsageQueryDto) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_ANALYTICS_READ_PERMISSION,
      'You do not have permission to view promotion analytics',
    );

    const baseWhere: Prisma.PromotionUsageWhereInput = {
      ...(query.campaignId ? { campaignId: query.campaignId } : {}),
      ...(query.couponId ? { couponId: query.couponId } : {}),
      ...(query.fromDate || query.toDate
        ? {
            createdAt: {
              ...(query.fromDate ? { gte: new Date(query.fromDate) } : {}),
              ...(query.toDate ? { lte: new Date(query.toDate) } : {}),
            },
          }
        : {}),
    };

    const [groupedByStatus, consumedUsages] = await Promise.all([
      this.prisma.promotionUsage.groupBy({
        by: ['usageStatus'],
        where: baseWhere,
        _count: { _all: true },
        _sum: { discountAmountPaise: true },
      }),
      this.prisma.promotionUsage.findMany({
        where: { ...baseWhere, usageStatus: PromotionUsageStatus.CONSUMED },
        include: {
          order: {
            select: {
              id: true,
              orderChannel: true,
              totalPayablePaise: true,
              orderStatus: true,
            },
          },
          campaign: { select: { id: true, campaignCode: true, name: true, campaignType: true } },
          coupon: { select: { id: true, code: true, couponType: true } },
        },
      }),
    ]);

    const statusCounts: Record<PromotionUsageStatus, number> = {
      AVAILABLE: 0,
      RESERVED: 0,
      CONSUMED: 0,
      RELEASED: 0,
      EXPIRED: 0,
    };
    for (const row of groupedByStatus) {
      statusCounts[row.usageStatus] = row._count._all;
    }

    const totalDiscountGrantedPaise = consumedUsages.reduce(
      (sum, u) => sum + u.discountAmountPaise,
      0,
    );

    const distinctOrderMap = new Map<
      string,
      { orderChannel: OrderChannel; totalPayablePaise: number }
    >();
    let firstOrderOfferCount = 0;

    for (const u of consumedUsages) {
      if (u.order) {
        distinctOrderMap.set(u.order.id, {
          orderChannel: u.order.orderChannel,
          totalPayablePaise: u.order.totalPayablePaise,
        });
      }
      if (
        u.campaign.campaignType === 'FIRST_ORDER_DISCOUNT' ||
        u.coupon?.couponType === 'FIRST_ORDER'
      ) {
        firstOrderOfferCount += 1;
      }
    }

    const distinctOrders = Array.from(distinctOrderMap.values());
    const b2cOrderCount = distinctOrders.filter((o) => o.orderChannel === OrderChannel.B2C).length;
    const b2bOrderCount = distinctOrders.filter((o) => o.orderChannel === OrderChannel.B2B).length;
    const sumOrderPayablePaise = distinctOrders.reduce((acc, o) => acc + o.totalPayablePaise, 0);
    const averageOrderValuePaise =
      distinctOrders.length > 0 ? Math.round(sumOrderPayablePaise / distinctOrders.length) : 0;

    return {
      usageCountsByStatus: statusCounts,
      completedRedemptionCount: statusCounts.CONSUMED,
      reservedCount: statusCounts.RESERVED,
      releasedCount: statusCounts.RELEASED,
      expiredCount: statusCounts.EXPIRED,
      totalDiscountGrantedPaise,
      successfulOrderCount: distinctOrders.length,
      b2cOrderCount,
      b2bOrderCount,
      firstOrderOfferUsageCount: firstOrderOfferCount,
      averageOrderValuePaise,
    };
  }

  async getPromotionHistory(actor: AuthenticatedActor, promotionId: string) {
    this.accessPolicy.assertStaffPermission(
      actor,
      PROMOTIONS_READ_PERMISSION,
      'You do not have permission to inspect promotion history',
    );

    const [campaign, coupon] = await Promise.all([
      this.prisma.promotionCampaign.findUnique({
        where: { id: promotionId },
        select: { id: true },
      }),
      this.prisma.coupon.findUnique({ where: { id: promotionId }, select: { id: true } }),
    ]);
    if (!campaign && !coupon) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.PROMOTION_NOT_FOUND,
        'Promotion campaign or coupon could not be found',
      );
    }

    const [approvalHistory, auditEvents] = await Promise.all([
      this.prisma.promotionApprovalHistory.findMany({
        where: { OR: [{ campaignId: promotionId }, { couponId: promotionId }] },
        orderBy: { recordedAt: 'desc' },
      }),
      this.prisma.promotionAuditEvent.findMany({
        where: { OR: [{ campaignId: promotionId }, { couponId: promotionId }] },
        orderBy: { recordedAt: 'desc' },
      }),
    ]);

    return { promotionId, approvalHistory, auditEvents };
  }
}
