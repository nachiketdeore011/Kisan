import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  BusinessAuditEventType,
  CartStatus,
  FulfilmentType,
  OrderAddressType,
  OrderChannel,
  OrderFulfilmentStatus,
  OrderStatus,
  OrderStatusActorType,
  OrderType,
  Prisma,
  ProductStatus,
  PublicationStatus,
  WarehouseStatus,
} from '../../generated/prisma/client';
import {
  BUSINESS_PRICING_MANAGE_PERMISSION,
  BUSINESS_PRICING_READ_PERMISSION,
  BusinessAccessPolicy,
} from './business-access.policy';
import { BUSINESS_ERROR_CODES, BusinessException } from './business-errors';
import { BusinessLifecycleService } from './business-lifecycle.service';
import { BusinessNotificationService } from './business-notification.service';
import { BusinessPricingService } from './business-pricing.service';
import { BusinessRepository } from './business.repository';
import { CreditNoteService } from '../credit-notes/credit-note.service';
import { InvoiceService } from '../invoices/invoice.service';
import { PromotionUsageService } from '../promotions/promotion-usage.service';
import { PromotionService } from '../promotions/promotion.service';
import type {
  AddBusinessCartItemDto,
  ApproveBusinessPricingRuleDto,
  AssignBusinessPricingTierDto,
  BusinessCatalogueQueryDto,
  CreateBusinessOrderDto,
  CreateBusinessPricingRuleDto,
  CreateBusinessPricingTierDto,
  ListBusinessOrdersQueryDto,
  ListBusinessPricingHistoryQueryDto,
  QuoteBusinessPricingDto,
  RejectBusinessPricingRuleDto,
  UpdateBusinessCartItemDto,
  UpdateBusinessPricingRuleDto,
  UpdateBusinessPricingTierDto,
  UpsertVariantCommercialControlDto,
  VariantPricingQueryDto,
} from './dto/business.dto';

@Injectable()
export class BusinessCommerceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: BusinessRepository,
    private readonly accessPolicy: BusinessAccessPolicy,
    private readonly lifecycleService: BusinessLifecycleService,
    private readonly pricingService: BusinessPricingService,
    private readonly notificationService: BusinessNotificationService,
    private readonly invoiceService: InvoiceService,
    private readonly creditNoteService: CreditNoteService,
    @Optional() private readonly promotionService?: PromotionService,
    @Optional() private readonly promotionUsageService?: PromotionUsageService,
  ) {}

  // =========================================================================
  // Admin Wholesale Pricing & Commercial Controls
  // =========================================================================

  async listPricingTiers(actor: AuthenticatedActor) {
    this.accessPolicy.assertStaffPermission(
      actor,
      BUSINESS_PRICING_READ_PERMISSION,
      'You do not have permission to view wholesale pricing tiers',
    );

    return this.prisma.businessPricingTier.findMany({
      include: {
        variantPriceTiers: {
          orderBy: [{ productVariantId: 'asc' }, { minQuantity: 'asc' }],
        },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async createPricingTier(
    actor: AuthenticatedActor,
    dto: CreateBusinessPricingTierDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      BUSINESS_PRICING_MANAGE_PERMISSION,
      'You do not have permission to create wholesale pricing tiers',
    );

    const tierCode = dto.tierCode.trim().toUpperCase();
    const effectiveFrom = new Date(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (effectiveTo && effectiveTo.getTime() <= effectiveFrom.getTime()) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'effectiveTo must be after effectiveFrom',
      );
    }

    const existing = await this.prisma.businessPricingTier.findUnique({ where: { tierCode } });
    if (existing) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_PRICING_CONFLICT,
        `Pricing tier code ${tierCode} already exists`,
      );
    }

    const now = new Date();
    const created = await this.prisma.businessPricingTier.create({
      data: {
        tierCode,
        tierName: dto.tierName.trim(),
        description: dto.description?.trim() || null,
        applicableBusinessCategories: (dto.applicableBusinessCategories ?? []).map((c) =>
          c.trim().toUpperCase(),
        ),
        isActive: dto.isActive ?? true,
        effectiveFrom,
        effectiveTo,
        createdByUserId: actor.userId,
        approvedByUserId: actor.userId,
        approvedAt: now,
      },
    });

    await this.repository.recordAuditEvent({
      pricingTierId: created.id,
      eventType: BusinessAuditEventType.PRICING_TIER_CREATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      correlationId,
      metadata: { tierCode: created.tierCode, tierName: created.tierName },
    });

    return created;
  }

  async updatePricingTier(
    actor: AuthenticatedActor,
    tierId: string,
    dto: UpdateBusinessPricingTierDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_PRICING_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may update wholesale pricing tiers',
    );

    const existing = await this.prisma.businessPricingTier.findUnique({ where: { id: tierId } });
    if (!existing) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Wholesale pricing tier could not be found',
      );
    }

    const effectiveTo =
      dto.effectiveTo === undefined
        ? existing.effectiveTo
        : dto.effectiveTo
          ? new Date(dto.effectiveTo)
          : null;
    if (effectiveTo && effectiveTo.getTime() <= existing.effectiveFrom.getTime()) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'effectiveTo must be after effectiveFrom',
      );
    }

    const updated = await this.prisma.businessPricingTier.update({
      where: { id: existing.id },
      data: {
        ...(dto.tierName !== undefined ? { tierName: dto.tierName.trim() } : {}),
        ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
        ...(dto.applicableBusinessCategories !== undefined
          ? {
              applicableBusinessCategories: dto.applicableBusinessCategories.map((c) =>
                c.trim().toUpperCase(),
              ),
            }
          : {}),
        ...(dto.effectiveTo !== undefined ? { effectiveTo } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    await this.repository.recordAuditEvent({
      pricingTierId: updated.id,
      eventType: BusinessAuditEventType.PRICING_TIER_CREATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      correlationId,
      metadata: {
        action: 'UPDATED',
        tierCode: updated.tierCode,
        isActive: updated.isActive,
      },
    });

    return updated;
  }

  async createPricingRuleProposal(
    actor: AuthenticatedActor,
    dto: CreateBusinessPricingRuleDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      BUSINESS_PRICING_MANAGE_PERMISSION,
      'You do not have permission to propose wholesale pricing rules',
    );

    const effectiveFrom = new Date(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    const maxQuantity = dto.maxQuantity ?? null;

    this.pricingService.assertValidQuantityAndDates({
      minQuantity: dto.minQuantity,
      maxQuantity,
      effectiveFrom,
      effectiveTo,
      unitPricePaise: dto.unitPricePaise,
    });

    return this.repository.runInTransaction(async (tx) => {
      const [tier, variant] = await Promise.all([
        tx.businessPricingTier.findUnique({ where: { id: dto.pricingTierId } }),
        tx.productVariant.findUnique({ where: { id: dto.productVariantId } }),
      ]);
      if (!tier) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Pricing tier could not be found',
        );
      }
      if (!variant) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Product variant could not be found',
        );
      }

      await this.repository.lockPricingRuleScopeForUpdate(
        dto.pricingTierId,
        dto.productVariantId,
        tx,
      );

      const existingRules = await tx.businessVariantPriceTier.findMany({
        where: {
          pricingTierId: dto.pricingTierId,
          productVariantId: dto.productVariantId,
          isActive: true,
        },
      });

      this.pricingService.assertNoOverlappingRules(
        {
          minQuantity: dto.minQuantity,
          maxQuantity,
          effectiveFrom,
          effectiveTo,
        },
        existingRules,
        [ApprovalStatus.APPROVED, ApprovalStatus.PENDING],
      );

      const latestApproved = existingRules
        .filter((r) => r.approvalStatus === ApprovalStatus.APPROVED)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];

      const proposal = await tx.businessVariantPriceTier.create({
        data: {
          pricingTierId: dto.pricingTierId,
          productVariantId: dto.productVariantId,
          minQuantity: dto.minQuantity,
          maxQuantity,
          unitPricePaise: dto.unitPricePaise,
          currency: (dto.currency ?? variant.currency ?? 'INR').toUpperCase(),
          effectiveFrom,
          effectiveTo,
          isActive: true,
          approvalStatus: ApprovalStatus.PENDING,
          changeReason: dto.changeReason.trim(),
          proposedByUserId: actor.userId,
        },
      });

      await this.repository.recordPriceHistory(
        {
          variantPriceTierId: proposal.id,
          pricingTierId: proposal.pricingTierId,
          productVariantId: proposal.productVariantId,
          previousPricePaise: latestApproved?.unitPricePaise ?? null,
          newPricePaise: proposal.unitPricePaise,
          minQuantity: proposal.minQuantity,
          maxQuantity: proposal.maxQuantity,
          effectiveFrom: proposal.effectiveFrom,
          action: 'PROPOSED',
          changeReason: proposal.changeReason,
          proposedByUserId: actor.userId,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          pricingTierId: proposal.pricingTierId,
          variantPriceTierId: proposal.id,
          eventType: BusinessAuditEventType.PRICING_RULE_PROPOSED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: proposal.changeReason,
          correlationId,
          metadata: {
            productVariantId: proposal.productVariantId,
            minQuantity: proposal.minQuantity,
            maxQuantity: proposal.maxQuantity,
            unitPricePaise: proposal.unitPricePaise,
          },
        },
        tx,
      );

      return proposal;
    });
  }

  async approvePricingRule(
    actor: AuthenticatedActor,
    ruleId: string,
    dto: ApproveBusinessPricingRuleDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_PRICING_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may approve wholesale pricing changes',
    );

    const now = new Date();
    return this.repository.runInTransaction(async (tx) => {
      const rule = await tx.businessVariantPriceTier.findUnique({ where: { id: ruleId } });
      if (!rule) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Wholesale pricing rule proposal could not be found',
        );
      }

      await this.repository.lockPricingRuleScopeForUpdate(
        rule.pricingTierId,
        rule.productVariantId,
        tx,
      );

      const fresh = await tx.businessVariantPriceTier.findUniqueOrThrow({ where: { id: ruleId } });
      this.lifecycleService.assertValidPricingProposalTransition(
        fresh.approvalStatus,
        ApprovalStatus.APPROVED,
      );

      const activeRules = await tx.businessVariantPriceTier.findMany({
        where: {
          pricingTierId: fresh.pricingTierId,
          productVariantId: fresh.productVariantId,
          isActive: true,
        },
      });

      this.pricingService.assertNoOverlappingRules(
        {
          id: fresh.id,
          minQuantity: fresh.minQuantity,
          maxQuantity: fresh.maxQuantity,
          effectiveFrom: fresh.effectiveFrom,
          effectiveTo: fresh.effectiveTo,
        },
        activeRules,
        [ApprovalStatus.APPROVED],
      );

      const approved = await tx.businessVariantPriceTier.update({
        where: { id: fresh.id },
        data: {
          approvalStatus: ApprovalStatus.APPROVED,
          approvedByUserId: actor.userId,
          approvedAt: now,
          rejectionReason: null,
        },
      });

      await this.repository.recordPriceHistory(
        {
          variantPriceTierId: approved.id,
          pricingTierId: approved.pricingTierId,
          productVariantId: approved.productVariantId,
          newPricePaise: approved.unitPricePaise,
          minQuantity: approved.minQuantity,
          maxQuantity: approved.maxQuantity,
          effectiveFrom: approved.effectiveFrom,
          action: 'APPROVED',
          changeReason: dto.reason?.trim() || approved.changeReason,
          proposedByUserId: approved.proposedByUserId,
          approvedByUserId: actor.userId,
          approvedAt: now,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          pricingTierId: approved.pricingTierId,
          variantPriceTierId: approved.id,
          eventType: BusinessAuditEventType.PRICING_RULE_APPROVED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason?.trim() || approved.changeReason,
          correlationId,
          metadata: {
            productVariantId: approved.productVariantId,
            unitPricePaise: approved.unitPricePaise,
          },
        },
        tx,
      );

      return approved;
    });
  }

  async rejectPricingRule(
    actor: AuthenticatedActor,
    ruleId: string,
    dto: RejectBusinessPricingRuleDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_PRICING_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may reject wholesale pricing changes',
    );

    const now = new Date();
    return this.repository.runInTransaction(async (tx) => {
      const rule = await tx.businessVariantPriceTier.findUnique({ where: { id: ruleId } });
      if (!rule) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Wholesale pricing rule proposal could not be found',
        );
      }

      this.lifecycleService.assertValidPricingProposalTransition(
        rule.approvalStatus,
        ApprovalStatus.REJECTED,
      );

      const rejected = await tx.businessVariantPriceTier.update({
        where: { id: rule.id },
        data: {
          approvalStatus: ApprovalStatus.REJECTED,
          isActive: false,
          rejectionReason: dto.reason.trim(),
          approvedByUserId: actor.userId,
          approvedAt: now,
        },
      });

      await this.repository.recordPriceHistory(
        {
          variantPriceTierId: rejected.id,
          pricingTierId: rejected.pricingTierId,
          productVariantId: rejected.productVariantId,
          newPricePaise: rejected.unitPricePaise,
          minQuantity: rejected.minQuantity,
          maxQuantity: rejected.maxQuantity,
          effectiveFrom: rejected.effectiveFrom,
          action: 'REJECTED',
          changeReason: dto.reason.trim(),
          proposedByUserId: rejected.proposedByUserId,
          approvedByUserId: actor.userId,
          approvedAt: now,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          pricingTierId: rejected.pricingTierId,
          variantPriceTierId: rejected.id,
          eventType: BusinessAuditEventType.PRICING_RULE_REJECTED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.reason.trim(),
          correlationId,
        },
        tx,
      );

      return rejected;
    });
  }

  async updatePricingRule(
    actor: AuthenticatedActor,
    ruleId: string,
    dto: UpdateBusinessPricingRuleDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertStaffPermission(
      actor,
      BUSINESS_PRICING_MANAGE_PERMISSION,
      'You do not have permission to update wholesale pricing rules',
    );

    const now = new Date();
    return this.repository.runInTransaction(async (tx) => {
      const rule = await tx.businessVariantPriceTier.findUnique({ where: { id: ruleId } });
      if (!rule) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Wholesale pricing rule could not be found',
        );
      }

      if (rule.approvalStatus === ApprovalStatus.REJECTED) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_PRICING_CONFLICT,
          'Rejected wholesale pricing rules cannot be modified',
        );
      }

      if (rule.approvalStatus === ApprovalStatus.APPROVED) {
        this.accessPolicy.assertMainAdminWithPermission(
          actor,
          BUSINESS_PRICING_MANAGE_PERMISSION,
          'Only MAIN_ADMIN may update or deactivate approved wholesale pricing rules',
        );
      }

      await this.repository.lockPricingRuleScopeForUpdate(
        rule.pricingTierId,
        rule.productVariantId,
        tx,
      );

      const minQuantity = dto.minQuantity ?? rule.minQuantity;
      const maxQuantity = dto.maxQuantity !== undefined ? dto.maxQuantity : rule.maxQuantity;
      const unitPricePaise = dto.unitPricePaise ?? rule.unitPricePaise;
      const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : rule.effectiveFrom;
      const effectiveTo =
        dto.effectiveTo !== undefined
          ? dto.effectiveTo
            ? new Date(dto.effectiveTo)
            : null
          : rule.effectiveTo;
      const isActive = dto.isActive ?? rule.isActive;

      this.pricingService.assertValidQuantityAndDates({
        minQuantity,
        maxQuantity,
        effectiveFrom,
        effectiveTo,
        unitPricePaise,
      });

      if (isActive) {
        const siblingRules = await tx.businessVariantPriceTier.findMany({
          where: {
            pricingTierId: rule.pricingTierId,
            productVariantId: rule.productVariantId,
            isActive: true,
          },
        });
        this.pricingService.assertNoOverlappingRules(
          { id: rule.id, minQuantity, maxQuantity, effectiveFrom, effectiveTo },
          siblingRules,
          [ApprovalStatus.APPROVED, ApprovalStatus.PENDING],
        );
      }

      const updated = await tx.businessVariantPriceTier.update({
        where: { id: rule.id },
        data: {
          minQuantity,
          maxQuantity,
          unitPricePaise,
          effectiveFrom,
          effectiveTo,
          isActive,
          changeReason: dto.changeReason.trim(),
        },
      });

      await this.repository.recordPriceHistory(
        {
          variantPriceTierId: updated.id,
          pricingTierId: updated.pricingTierId,
          productVariantId: updated.productVariantId,
          previousPricePaise: rule.unitPricePaise,
          newPricePaise: updated.unitPricePaise,
          previousMinQuantity: rule.minQuantity,
          previousMaxQuantity: rule.maxQuantity,
          minQuantity: updated.minQuantity,
          maxQuantity: updated.maxQuantity,
          effectiveFrom: updated.effectiveFrom,
          action: !updated.isActive && rule.isActive ? 'DEACTIVATED' : 'UPDATED',
          changeReason: dto.changeReason.trim(),
          proposedByUserId: actor.userId,
          approvedByUserId:
            updated.approvalStatus === ApprovalStatus.APPROVED ? actor.userId : null,
          approvedAt: updated.approvalStatus === ApprovalStatus.APPROVED ? now : null,
        },
        tx,
      );

      await this.repository.recordAuditEvent(
        {
          pricingTierId: updated.pricingTierId,
          variantPriceTierId: updated.id,
          eventType: BusinessAuditEventType.PRICING_RULE_PROPOSED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.changeReason.trim(),
          correlationId,
          metadata: {
            action: !updated.isActive && rule.isActive ? 'DEACTIVATED' : 'UPDATED',
            previousUnitPricePaise: rule.unitPricePaise,
            newUnitPricePaise: updated.unitPricePaise,
          },
        },
        tx,
      );

      return updated;
    });
  }

  async assignPricingTierToBusiness(
    actor: AuthenticatedActor,
    businessId: string,
    dto: AssignBusinessPricingTierDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_PRICING_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may assign wholesale pricing tiers to business accounts',
    );

    const effectiveFrom = new Date(dto.effectiveFrom);
    const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (effectiveTo && effectiveTo.getTime() <= effectiveFrom.getTime()) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'effectiveTo must be after effectiveFrom',
      );
    }

    const now = new Date();
    const outcome = await this.repository.runInTransaction(async (tx) => {
      await this.repository.lockBusinessProfileForUpdate(businessId, tx);

      const [business, tier] = await Promise.all([
        tx.businessProfile.findUnique({ where: { id: businessId } }),
        tx.businessPricingTier.findUnique({ where: { id: dto.pricingTierId } }),
      ]);

      if (!business) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Business profile could not be found',
        );
      }
      if (!tier || !tier.isActive) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_PRICING_NOT_AVAILABLE,
          'Selected pricing tier does not exist or is inactive',
        );
      }

      await tx.businessPricingAssignment.updateMany({
        where: { businessProfileId: business.id, isActive: true },
        data: { isActive: false },
      });

      const assignment = await tx.businessPricingAssignment.create({
        data: {
          businessProfileId: business.id,
          pricingTierId: tier.id,
          assignedByUserId: actor.userId,
          approvalStatus: ApprovalStatus.APPROVED,
          approvedByUserId: actor.userId,
          approvedAt: now,
          effectiveFrom,
          effectiveTo,
          assignmentReason: dto.assignmentReason.trim(),
          isActive: true,
        },
        include: { pricingTier: true },
      });

      await this.repository.recordAuditEvent(
        {
          businessProfileId: business.id,
          pricingTierId: tier.id,
          eventType: BusinessAuditEventType.PRICING_ASSIGNED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason: dto.assignmentReason.trim(),
          correlationId,
          metadata: { tierCode: tier.tierCode, tierName: tier.tierName },
        },
        tx,
      );

      return { assignment, business, tier };
    });

    await this.notificationService.notifyBusinessCustomer({
      trigger: 'BUSINESS_PRICING_TIER_ASSIGNED',
      dedupKey: `biz_tier_assigned_${outcome.assignment.id}`,
      customerId: outcome.business.customerId,
      businessName: outcome.business.businessName,
      tierName: outcome.tier.tierName,
      correlationId,
    });

    return outcome.assignment;
  }

  async getPricingHistory(actor: AuthenticatedActor, query: ListBusinessPricingHistoryQueryDto) {
    this.accessPolicy.assertStaffPermission(
      actor,
      BUSINESS_PRICING_READ_PERMISSION,
      'You do not have permission to view wholesale pricing history',
    );

    return this.prisma.businessPriceHistory.findMany({
      where: {
        ...(query.productVariantId ? { productVariantId: query.productVariantId } : {}),
        ...(query.pricingTierId ? { pricingTierId: query.pricingTierId } : {}),
      },
      include: {
        pricingTier: { select: { tierCode: true, tierName: true } },
        productVariant: { select: { sku: true, variantName: true } },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
  }

  async upsertVariantCommercialControl(
    actor: AuthenticatedActor,
    variantId: string,
    dto: UpsertVariantCommercialControlDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertMainAdminWithPermission(
      actor,
      BUSINESS_PRICING_MANAGE_PERMISSION,
      'Only MAIN_ADMIN may configure variant B2B commercial controls',
    );

    if (
      dto.maxOrderQuantity !== undefined &&
      dto.maxOrderQuantity !== null &&
      dto.maxOrderQuantity < dto.minOrderQuantity
    ) {
      throw new BusinessException(
        HttpStatus.BAD_REQUEST,
        BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
        'maxOrderQuantity must be greater than or equal to minOrderQuantity',
      );
    }

    const variant = await this.prisma.productVariant.findUnique({ where: { id: variantId } });
    if (!variant) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Product variant could not be found',
      );
    }

    const saved = await this.prisma.businessVariantCommercialControl.upsert({
      where: { productVariantId: variantId },
      update: {
        minOrderQuantity: dto.minOrderQuantity,
        maxOrderQuantity: dto.maxOrderQuantity ?? null,
        isB2bOrderable: dto.isB2bOrderable ?? true,
        updatedByUserId: actor.userId,
      },
      create: {
        productVariantId: variantId,
        minOrderQuantity: dto.minOrderQuantity,
        maxOrderQuantity: dto.maxOrderQuantity ?? null,
        isB2bOrderable: dto.isB2bOrderable ?? true,
        updatedByUserId: actor.userId,
      },
    });

    await this.repository.recordAuditEvent({
      eventType: BusinessAuditEventType.BUSINESS_CONTROLS_UPDATED,
      actorType: OrderStatusActorType.STAFF,
      actorUserId: actor.userId,
      correlationId,
      metadata: {
        productVariantId: variantId,
        minOrderQuantity: saved.minOrderQuantity,
        maxOrderQuantity: saved.maxOrderQuantity,
        isB2bOrderable: saved.isB2bOrderable,
      },
    });

    return saved;
  }

  // =========================================================================
  // Customer B2B Catalogue, Variant Pricing, Cart, Checkout, History & Reorder
  // =========================================================================

  async getWholesaleCategories(actor: AuthenticatedActor) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const { business, globalConfig } = await this.loadPurchasingContext(actor, now);

    const categories = await this.prisma.category.findMany({
      where: { isActive: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
    });

    const allowedCategories = categories.filter((cat) =>
      this.isCategoryAllowedForBusiness(cat.id, business, globalConfig),
    );

    return {
      businessProfileId: business.id,
      categories: allowedCategories.map((c) => ({
        categoryId: c.id,
        name: c.name,
        slug: c.slug,
        description: c.description,
      })),
    };
  }

  async getWholesaleCatalogue(actor: AuthenticatedActor, query: BusinessCatalogueQueryDto) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const { business, assignment, globalConfig } = await this.loadPurchasingContext(actor, now);

    const products = await this.prisma.product.findMany({
      where: {
        publicationStatus: PublicationStatus.PUBLISHED,
        productStatus: ProductStatus.ACTIVE,
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        variants: {
          where: { isActive: true },
          include: {
            businessCommercialControl: true,
            businessPriceTiers: assignment
              ? {
                  where: {
                    pricingTierId: assignment.pricingTierId,
                    approvalStatus: ApprovalStatus.APPROVED,
                    isActive: true,
                  },
                  orderBy: { minQuantity: 'asc' },
                }
              : false,
          },
          orderBy: { sellingPricePaise: 'asc' },
        },
      },
      orderBy: { name: 'asc' },
    });

    const filteredProducts = products.filter((p) =>
      this.isCategoryAllowedForBusiness(p.categoryId, business, globalConfig),
    );
    const variantIds = filteredProducts.flatMap((p) => p.variants.map((v) => v.id));
    const stockMap = await this.repository.getSellableStockByVariantIds(variantIds, now);
    const allowFallback =
      business.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;
    const tierEffective = Boolean(
      assignment &&
      assignment.pricingTier.isActive &&
      this.pricingService.isEffectiveAt(
        assignment.pricingTier.effectiveFrom,
        assignment.pricingTier.effectiveTo,
        now,
      ),
    );

    return {
      businessProfileId: business.id,
      assignedTier: assignment
        ? {
            tierId: assignment.pricingTier.id,
            tierCode: assignment.pricingTier.tierCode,
            tierName: assignment.pricingTier.tierName,
          }
        : null,
      items: filteredProducts.map((product) => ({
        productId: product.id,
        name: product.name,
        slug: product.slug,
        category: product.category,
        variants: product.variants
          .filter((v) => v.businessCommercialControl?.isB2bOrderable !== false)
          .map((variant) => {
            const moq = variant.businessCommercialControl?.minOrderQuantity ?? 1;
            const maxQty =
              variant.businessCommercialControl?.maxOrderQuantity ??
              business.maxOrderQuantity ??
              globalConfig.defaultMaxOrderQuantity ??
              null;
            const effectiveRules = tierEffective
              ? (variant.businessPriceTiers ?? []).filter((r) =>
                  this.pricingService.isEffectiveAt(r.effectiveFrom, r.effectiveTo, now),
                )
              : [];
            const availableStock = stockMap.get(variant.id) ?? 0;

            return {
              variantId: variant.id,
              sku: variant.sku,
              variantName: variant.variantName,
              packageQuantity: variant.packageQuantity,
              packageUnit: variant.packageUnit,
              currency: variant.currency,
              minOrderQuantity: moq,
              maxOrderQuantity: maxQty,
              availableStock,
              inStock: availableStock >= moq,
              retailFallbackUnitPricePaise: allowFallback ? variant.sellingPricePaise : null,
              quantityBreaks: effectiveRules.map((r) => ({
                ruleId: r.id,
                minQuantity: r.minQuantity,
                maxQuantity: r.maxQuantity,
                unitPricePaise: r.unitPricePaise,
                currency: r.currency,
                effectiveFrom: r.effectiveFrom.toISOString(),
                effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString() : null,
                approvalStatus: r.approvalStatus,
              })),
            };
          }),
      })),
    };
  }

  async getProductForBusiness(actor: AuthenticatedActor, productId: string) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const { business, assignment, globalConfig } = await this.loadPurchasingContext(actor, now);

    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        publicationStatus: PublicationStatus.PUBLISHED,
        productStatus: ProductStatus.ACTIVE,
      },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        variants: {
          where: { isActive: true },
          include: {
            businessCommercialControl: true,
            businessPriceTiers: assignment
              ? {
                  where: {
                    pricingTierId: assignment.pricingTierId,
                    approvalStatus: ApprovalStatus.APPROVED,
                    isActive: true,
                  },
                  orderBy: { minQuantity: 'asc' },
                }
              : false,
          },
          orderBy: { sellingPricePaise: 'asc' },
        },
      },
    });

    if (
      !product ||
      !this.isCategoryAllowedForBusiness(product.categoryId, business, globalConfig)
    ) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Product could not be found in your B2B wholesale catalogue',
      );
    }

    const variantIds = product.variants.map((v) => v.id);
    const stockMap = await this.repository.getSellableStockByVariantIds(variantIds, now);
    const allowFallback =
      business.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;
    const tierEffective = Boolean(
      assignment &&
      assignment.pricingTier.isActive &&
      this.pricingService.isEffectiveAt(
        assignment.pricingTier.effectiveFrom,
        assignment.pricingTier.effectiveTo,
        now,
      ),
    );

    return {
      businessProfileId: business.id,
      productId: product.id,
      name: product.name,
      slug: product.slug,
      description: product.description,
      category: product.category,
      variants: product.variants
        .filter((v) => v.businessCommercialControl?.isB2bOrderable !== false)
        .map((variant) => {
          const moq = variant.businessCommercialControl?.minOrderQuantity ?? 1;
          const maxQty =
            variant.businessCommercialControl?.maxOrderQuantity ??
            business.maxOrderQuantity ??
            globalConfig.defaultMaxOrderQuantity ??
            null;
          const effectiveRules = tierEffective
            ? (variant.businessPriceTiers ?? []).filter((r) =>
                this.pricingService.isEffectiveAt(r.effectiveFrom, r.effectiveTo, now),
              )
            : [];
          const availableStock = stockMap.get(variant.id) ?? 0;
          return {
            variantId: variant.id,
            sku: variant.sku,
            variantName: variant.variantName,
            packageQuantity: variant.packageQuantity,
            packageUnit: variant.packageUnit,
            weightGrams: variant.weightGrams,
            currency: variant.currency,
            minOrderQuantity: moq,
            maxOrderQuantity: maxQty,
            availableStock,
            inStock: availableStock >= moq,
            retailFallbackUnitPricePaise: allowFallback ? variant.sellingPricePaise : null,
            quantityBreaks: effectiveRules.map((r) => ({
              ruleId: r.id,
              minQuantity: r.minQuantity,
              maxQuantity: r.maxQuantity,
              unitPricePaise: r.unitPricePaise,
              currency: r.currency,
              effectiveFrom: r.effectiveFrom.toISOString(),
              effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString() : null,
              approvalStatus: r.approvalStatus,
            })),
          };
        }),
    };
  }

  async quoteBusinessPricing(actor: AuthenticatedActor, dto: QuoteBusinessPricingDto) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const { business, assignment, globalConfig } = await this.loadPurchasingContext(actor, now);

    const seen = new Set<string>();
    for (const item of dto.items) {
      if (seen.has(item.variantId)) {
        throw new BusinessException(
          HttpStatus.BAD_REQUEST,
          BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
          'Duplicate variantId entries are not allowed in pricing quote request',
        );
      }
      seen.add(item.variantId);
    }

    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: dto.items.map((i) => i.variantId) } },
      include: {
        product: true,
        businessCommercialControl: true,
        businessPriceTiers: assignment
          ? {
              where: {
                pricingTierId: assignment.pricingTierId,
                approvalStatus: ApprovalStatus.APPROVED,
                isActive: true,
              },
            }
          : false,
      },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const stockMap = await this.repository.getSellableStockByVariantIds(
      dto.items.map((i) => i.variantId),
      now,
    );

    const tierEffective = Boolean(
      assignment &&
      assignment.pricingTier.isActive &&
      this.pricingService.isEffectiveAt(
        assignment.pricingTier.effectiveFrom,
        assignment.pricingTier.effectiveTo,
        now,
      ),
    );
    const allowFallback =
      business.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;

    let subtotalPaise = 0;
    const lines = dto.items.map((item) => {
      const variant = variantMap.get(item.variantId);
      if (
        !variant ||
        !variant.isActive ||
        variant.product.publicationStatus !== PublicationStatus.PUBLISHED ||
        variant.product.productStatus !== ProductStatus.ACTIVE
      ) {
        throw new BusinessException(
          HttpStatus.NOT_FOUND,
          BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
          'Product variant could not be found or is inactive',
        );
      }

      if (
        variant.businessCommercialControl?.isB2bOrderable === false ||
        !this.isCategoryAllowedForBusiness(variant.product.categoryId, business, globalConfig)
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          `SKU ${variant.sku} is restricted for this business account`,
        );
      }

      const moq = variant.businessCommercialControl?.minOrderQuantity ?? 1;
      const maxQty =
        variant.businessCommercialControl?.maxOrderQuantity ??
        business.maxOrderQuantity ??
        globalConfig.defaultMaxOrderQuantity ??
        null;

      const resolved = this.pricingService.resolveVariantPriceForQuantity({
        quantity: item.quantity,
        rules: variant.businessPriceTiers ?? [],
        now,
        tierIsActiveAndEffective: tierEffective,
        retailUnitPricePaise: variant.sellingPricePaise,
        currency: variant.currency,
        allowRetailFallback: allowFallback,
        minOrderQuantity: moq,
        maxOrderQuantity: maxQty,
      });

      const availableStock = stockMap.get(variant.id) ?? 0;
      if (availableStock < item.quantity) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_INSUFFICIENT_STOCK,
          `Insufficient available stock for SKU ${variant.sku} (available: ${availableStock})`,
        );
      }

      subtotalPaise += resolved.lineTotalPaise;
      return {
        productId: variant.product.id,
        productName: variant.product.name,
        variantId: variant.id,
        sku: variant.sku,
        variantName: variant.variantName,
        quantity: item.quantity,
        unitPricePaise: resolved.unitPricePaise,
        lineTotalPaise: resolved.lineTotalPaise,
        currency: resolved.currency,
        pricingSource: resolved.pricingSource,
        pricingRuleId: resolved.pricingRuleId,
        availableStock,
      };
    });

    const minOrderValuePaise =
      business.minOrderValuePaise ?? globalConfig.defaultMinOrderValuePaise ?? 0;
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000);

    return {
      businessProfileId: business.id,
      assignedTierCode: assignment?.pricingTier.tierCode ?? null,
      currency: 'INR',
      items: lines,
      subtotalPaise,
      minOrderValuePaise,
      meetsMinimumOrderValue: minOrderValuePaise <= 0 || subtotalPaise >= minOrderValuePaise,
      quotedAt: now.toISOString(),
      quoteExpiresAt: expiresAt.toISOString(),
    };
  }

  async getVariantPricingForBusiness(
    actor: AuthenticatedActor,
    productId: string,
    variantId: string,
    query: VariantPricingQueryDto,
  ) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const { business, assignment, globalConfig } = await this.loadPurchasingContext(actor, now);

    const variant = await this.prisma.productVariant.findFirst({
      where: {
        id: variantId,
        productId,
        isActive: true,
        product: {
          publicationStatus: PublicationStatus.PUBLISHED,
          productStatus: ProductStatus.ACTIVE,
        },
      },
      include: {
        product: { select: { id: true, name: true, categoryId: true } },
        businessCommercialControl: true,
        businessPriceTiers: assignment
          ? {
              where: {
                pricingTierId: assignment.pricingTierId,
                approvalStatus: ApprovalStatus.APPROVED,
                isActive: true,
              },
              orderBy: { minQuantity: 'asc' },
            }
          : false,
      },
    });

    if (!variant) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Product variant could not be found',
      );
    }

    if (
      variant.businessCommercialControl?.isB2bOrderable === false ||
      !this.isCategoryAllowedForBusiness(variant.product.categoryId, business, globalConfig)
    ) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
        'This product variant is not permitted for your business account',
      );
    }

    const moq = variant.businessCommercialControl?.minOrderQuantity ?? 1;
    const maxQty =
      variant.businessCommercialControl?.maxOrderQuantity ??
      business.maxOrderQuantity ??
      globalConfig.defaultMaxOrderQuantity ??
      null;
    const quantity = query.quantity ?? moq;
    const allowFallback =
      business.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;
    const tierEffective = Boolean(
      assignment &&
      assignment.pricingTier.isActive &&
      this.pricingService.isEffectiveAt(
        assignment.pricingTier.effectiveFrom,
        assignment.pricingTier.effectiveTo,
        now,
      ),
    );
    const rules = variant.businessPriceTiers ?? [];
    const resolution = this.pricingService.resolveVariantPriceForQuantity({
      quantity,
      rules,
      now,
      tierIsActiveAndEffective: tierEffective,
      retailUnitPricePaise: variant.sellingPricePaise,
      currency: variant.currency,
      allowRetailFallback: allowFallback,
      minOrderQuantity: moq,
      maxOrderQuantity: maxQty,
    });

    const stockMap = await this.repository.getSellableStockByVariantIds([variant.id], now);

    return {
      productId: variant.product.id,
      productName: variant.product.name,
      variantId: variant.id,
      sku: variant.sku,
      variantName: variant.variantName,
      requestedQuantity: quantity,
      minOrderQuantity: moq,
      maxOrderQuantity: maxQty,
      availableStock: stockMap.get(variant.id) ?? 0,
      assignedTierCode: assignment?.pricingTier.tierCode ?? null,
      unitPricePaise: resolution.unitPricePaise,
      lineTotalPaise: resolution.lineTotalPaise,
      currency: resolution.currency,
      pricingSource: resolution.pricingSource,
      pricingRuleId: resolution.pricingRuleId,
      quantityBreaks: (tierEffective
        ? rules.filter((r) =>
            this.pricingService.isEffectiveAt(r.effectiveFrom, r.effectiveTo, now),
          )
        : []
      ).map((r) => ({
        ruleId: r.id,
        minQuantity: r.minQuantity,
        maxQuantity: r.maxQuantity,
        unitPricePaise: r.unitPricePaise,
        currency: r.currency,
        effectiveFrom: r.effectiveFrom.toISOString(),
        effectiveTo: r.effectiveTo ? r.effectiveTo.toISOString() : null,
        approvalStatus: r.approvalStatus,
      })),
    };
  }

  async getOwnBusinessCart(actor: AuthenticatedActor) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const { business, assignment, globalConfig } = await this.loadPurchasingContext(actor, now);

    const cart = await this.prisma.cart.findFirst({
      where: {
        customerId: business.customerId,
        orderChannel: OrderChannel.B2B,
        businessProfileId: business.id,
        status: CartStatus.ACTIVE,
      },
      include: {
        items: {
          include: {
            productVariant: {
              include: {
                product: true,
                businessCommercialControl: true,
                businessPriceTiers: assignment
                  ? {
                      where: {
                        pricingTierId: assignment.pricingTierId,
                        approvalStatus: ApprovalStatus.APPROVED,
                        isActive: true,
                      },
                    }
                  : false,
              },
            },
          },
          orderBy: { addedAt: 'asc' },
        },
      },
    });

    const minOrderValuePaise =
      business.minOrderValuePaise ?? globalConfig.defaultMinOrderValuePaise ?? 0;

    if (!cart || cart.items.length === 0) {
      return {
        cartId: cart?.id ?? null,
        businessProfileId: business.id,
        orderChannel: OrderChannel.B2B,
        items: [],
        subtotalPaise: 0,
        minOrderValuePaise,
        meetsMinimumOrderValue: minOrderValuePaise <= 0,
      };
    }

    const tierEffective = Boolean(
      assignment &&
      assignment.pricingTier.isActive &&
      this.pricingService.isEffectiveAt(
        assignment.pricingTier.effectiveFrom,
        assignment.pricingTier.effectiveTo,
        now,
      ),
    );
    const allowFallback =
      business.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;

    let subtotalPaise = 0;
    const items = cart.items.map((item) => {
      const moq = item.productVariant.businessCommercialControl?.minOrderQuantity ?? 1;
      const maxQty =
        item.productVariant.businessCommercialControl?.maxOrderQuantity ??
        business.maxOrderQuantity ??
        globalConfig.defaultMaxOrderQuantity ??
        null;

      const resolved = this.pricingService.resolveVariantPriceForQuantity({
        quantity: item.quantity,
        rules: item.productVariant.businessPriceTiers ?? [],
        now,
        tierIsActiveAndEffective: tierEffective,
        retailUnitPricePaise: item.productVariant.sellingPricePaise,
        currency: item.productVariant.currency,
        allowRetailFallback: allowFallback,
        minOrderQuantity: moq,
        maxOrderQuantity: maxQty,
      });
      subtotalPaise += resolved.lineTotalPaise;

      return {
        cartItemId: item.id,
        productVariantId: item.productVariantId,
        sku: item.productVariant.sku,
        productName: item.productVariant.product.name,
        variantName: item.productVariant.variantName,
        quantity: item.quantity,
        unitPricePaise: resolved.unitPricePaise,
        lineTotalPaise: resolved.lineTotalPaise,
        pricingSource: resolved.pricingSource,
        pricingRuleId: resolved.pricingRuleId,
      };
    });

    const promoEval = this.promotionService
      ? await this.promotionService.evaluateForItems({
          now,
          orderChannel: 'B2B',
          customerId: business.customerId,
          businessContext: {
            businessProfileId: business.id,
            isApprovedActive: true,
            pricingTierId: assignment?.pricingTierId ?? null,
            hasWholesalePricingApplied: items.some((i) => i.pricingSource === 'WHOLESALE_TIER'),
          },
          items: items.map((i, idx) => {
            const ci = cart.items[idx]!;
            return {
              lineKey: i.cartItemId,
              productId: ci.productVariant.productId,
              productVariantId: i.productVariantId,
              categoryId: ci.productVariant.product.categoryId,
              sku: i.sku,
              productName: i.productName,
              variantName: i.variantName,
              quantity: i.quantity,
              authoritativeUnitPricePaise: i.unitPricePaise,
              isWholesalePriced: i.pricingSource === 'WHOLESALE_TIER',
              availableStock: Number.MAX_SAFE_INTEGER,
            };
          }),
          appliedCouponCode: cart.appliedCouponCode,
          strictCouponValidation: false,
        })
      : null;

    const discountAmountPaise = promoEval?.totalDiscountPaise ?? 0;
    const totalPayablePaise = Math.max(0, subtotalPaise - discountAmountPaise);

    return {
      cartId: cart.id,
      businessProfileId: business.id,
      orderChannel: OrderChannel.B2B,
      items,
      subtotalPaise,
      discountAmountPaise,
      promotionSavingsPaise: discountAmountPaise,
      appliedCouponCode: promoEval?.appliedCouponCode ?? cart.appliedCouponCode ?? null,
      appliedPromotions: promoEval?.appliedPromotions ?? [],
      totalPayablePaise,
      minOrderValuePaise,
      meetsMinimumOrderValue: subtotalPaise >= minOrderValuePaise,
    };
  }

  async addOrSetCartItem(
    actor: AuthenticatedActor,
    dto: AddBusinessCartItemDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);
    return this.upsertCartLineItem(actor, dto.productVariantId, dto.quantity, correlationId);
  }

  async updateCartItem(
    actor: AuthenticatedActor,
    itemId: string,
    dto: UpdateBusinessCartItemDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);
    const now = new Date();
    const { business } = await this.loadPurchasingContext(actor, now, 'orders.manage');

    const cart = await this.prisma.cart.findFirst({
      where: {
        customerId: business.customerId,
        orderChannel: OrderChannel.B2B,
        businessProfileId: business.id,
        status: CartStatus.ACTIVE,
      },
      include: { items: { select: { id: true, productVariantId: true } } },
    });

    const matchedCartItem = cart?.items.find(
      (i) => i.id === itemId || i.productVariantId === itemId,
    );
    const targetVariantId = matchedCartItem?.productVariantId ?? itemId;
    return this.upsertCartLineItem(actor, targetVariantId, dto.quantity, correlationId);
  }

  async removeCartItem(actor: AuthenticatedActor, itemId: string) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const { business } = await this.loadPurchasingContext(actor, now, 'orders.manage');

    const cart = await this.prisma.cart.findFirst({
      where: {
        customerId: business.customerId,
        orderChannel: OrderChannel.B2B,
        businessProfileId: business.id,
        status: CartStatus.ACTIVE,
      },
      select: { id: true },
    });
    if (cart) {
      await this.prisma.cartItem.deleteMany({
        where: {
          cartId: cart.id,
          OR: [{ id: itemId }, { productVariantId: itemId }],
        },
      });
    }

    return this.getOwnBusinessCart(actor);
  }

  async validateBusinessCheckout(actor: AuthenticatedActor, dto: CreateBusinessOrderDto) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const { business, assignment, globalConfig } = await this.loadPurchasingContext(
      actor,
      now,
      'orders.manage',
    );

    if (dto.quoteExpiresAt && now.getTime() > new Date(dto.quoteExpiresAt).getTime()) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_PRICING_EXPIRED,
        'Wholesale price quote has expired; please refresh your quote before checkout',
      );
    }

    const activeCart = await this.prisma.cart.findFirst({
      where: {
        customerId: business.customerId,
        orderChannel: OrderChannel.B2B,
        businessProfileId: business.id,
        status: CartStatus.ACTIVE,
      },
      include: { items: true },
    });

    const requestedItems = dto.items?.length
      ? dto.items
      : (activeCart?.items.map((ci) => ({
          productVariantId: ci.productVariantId,
          quantity: ci.quantity,
          unitPricePaise: undefined,
        })) ?? []);

    if (requestedItems.length === 0) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
        'No items present for B2B checkout',
      );
    }

    const seenVariantIds = new Set<string>();
    for (const reqItem of requestedItems) {
      if (seenVariantIds.has(reqItem.productVariantId)) {
        throw new BusinessException(
          HttpStatus.BAD_REQUEST,
          BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
          'Duplicate productVariantId entries are not allowed in checkout payload',
        );
      }
      seenVariantIds.add(reqItem.productVariantId);
    }

    const tierEffective = Boolean(
      assignment &&
      assignment.pricingTier.isActive &&
      this.pricingService.isEffectiveAt(
        assignment.pricingTier.effectiveFrom,
        assignment.pricingTier.effectiveTo,
        now,
      ),
    );
    const allowFallback =
      business.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;

    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: requestedItems.map((i) => i.productVariantId) } },
      include: {
        product: true,
        businessCommercialControl: true,
        businessPriceTiers: assignment
          ? {
              where: {
                pricingTierId: assignment.pricingTierId,
                approvalStatus: ApprovalStatus.APPROVED,
                isActive: true,
              },
            }
          : false,
      },
    });
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const stockMap = await this.repository.getSellableStockByVariantIds(
      requestedItems.map((i) => i.productVariantId),
      now,
    );

    let productSubtotalPaise = 0;
    const validatedItems = requestedItems.map((reqItem) => {
      const variant = variantMap.get(reqItem.productVariantId);
      if (
        !variant ||
        !variant.isActive ||
        variant.product.publicationStatus !== PublicationStatus.PUBLISHED ||
        variant.product.productStatus !== ProductStatus.ACTIVE
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          'One or more requested product variants are inactive or unavailable',
        );
      }
      if (
        variant.businessCommercialControl?.isB2bOrderable === false ||
        !this.isCategoryAllowedForBusiness(variant.product.categoryId, business, globalConfig)
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          `SKU ${variant.sku} is restricted for this business account`,
        );
      }
      const moq = variant.businessCommercialControl?.minOrderQuantity ?? 1;
      const maxQty =
        variant.businessCommercialControl?.maxOrderQuantity ??
        business.maxOrderQuantity ??
        globalConfig.defaultMaxOrderQuantity ??
        null;
      const resolved = this.pricingService.resolveVariantPriceForQuantity({
        quantity: reqItem.quantity,
        rules: variant.businessPriceTiers ?? [],
        now,
        tierIsActiveAndEffective: tierEffective,
        retailUnitPricePaise: variant.sellingPricePaise,
        currency: variant.currency,
        allowRetailFallback: allowFallback,
        minOrderQuantity: moq,
        maxOrderQuantity: maxQty,
      });
      if (
        reqItem.unitPricePaise !== undefined &&
        reqItem.unitPricePaise !== resolved.unitPricePaise
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_PRICE_CHANGED,
          `Submitted unit price for SKU ${variant.sku} no longer matches authoritative wholesale pricing`,
        );
      }
      const available = stockMap.get(variant.id) ?? 0;
      if (available < reqItem.quantity) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_INSUFFICIENT_STOCK,
          `Insufficient sellable stock for SKU ${variant.sku}`,
        );
      }

      productSubtotalPaise += resolved.lineTotalPaise;
      return {
        productVariantId: variant.id,
        sku: variant.sku,
        productName: variant.product.name,
        variantName: variant.variantName,
        quantity: reqItem.quantity,
        unitPricePaise: resolved.unitPricePaise,
        lineTotalPaise: resolved.lineTotalPaise,
        pricingSource: resolved.pricingSource,
        pricingRuleId: resolved.pricingRuleId,
      };
    });

    const effectiveMinOrderValue =
      business.minOrderValuePaise ?? globalConfig.defaultMinOrderValuePaise ?? 0;
    if (effectiveMinOrderValue > 0 && productSubtotalPaise < effectiveMinOrderValue) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_MINIMUM_ORDER_NOT_MET,
        `Order subtotal ${productSubtotalPaise} paise does not meet minimum B2B order value ${effectiveMinOrderValue} paise`,
      );
    }
    if (dto.quotedSubtotalPaise !== undefined && dto.quotedSubtotalPaise !== productSubtotalPaise) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_PRICE_CHANGED,
        'Wholesale pricing has changed since your last quote; please review updated totals',
      );
    }
    if (dto.expectedTotalPaise !== undefined && dto.expectedTotalPaise !== productSubtotalPaise) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
        'Submitted order total does not match authoritative server calculation',
      );
    }

    const fulfilmentType = dto.fulfilmentType ?? FulfilmentType.HOME_DELIVERY;
    if (fulfilmentType === FulfilmentType.COMPANY_PICKUP && dto.pickupWarehouseId) {
      const wh = await this.prisma.warehouse.findUnique({ where: { id: dto.pickupWarehouseId } });
      if (!wh || wh.status !== WarehouseStatus.ACTIVE) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          'Selected pickup warehouse is inactive or unavailable',
        );
      }
    } else {
      let pinCode = business.pinCode;
      const selectedAddrId = dto.addressId ?? business.defaultDeliveryAddressId;
      if (selectedAddrId) {
        const savedAddr = await this.prisma.customerAddress.findFirst({
          where: { id: selectedAddrId, customerId: business.customerId },
        });
        if (!savedAddr) {
          throw new BusinessException(
            HttpStatus.NOT_FOUND,
            BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
            'Selected delivery address could not be found',
          );
        }
        pinCode = savedAddr.pinCode;
      }
      if (
        business.allowedPostalCodes.length > 0 &&
        !business.allowedPostalCodes.includes(pinCode)
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          `Delivery postal code ${pinCode} is outside configured business delivery restrictions`,
        );
      }
    }

    return {
      valid: true,
      businessProfileId: business.id,
      requiresAdvancePayment: true,
      currency: 'INR',
      subtotalPaise: productSubtotalPaise,
      totalPayablePaise: productSubtotalPaise,
      minOrderValuePaise: effectiveMinOrderValue,
      items: validatedItems,
      validatedAt: now.toISOString(),
    };
  }

  async checkoutBusinessOrder(
    actor: AuthenticatedActor,
    dto: CreateBusinessOrderDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const result = await this.repository.runInTransaction(async (tx) => {
      const resolvedAccess = await this.repository.resolveCustomerAccessibleBusiness(
        actor,
        'orders.manage',
        tx,
      );
      const business = resolvedAccess?.business ?? null;
      this.accessPolicy.assertApprovedActiveBusinessForPurchasing(business);
      await this.repository.lockBusinessProfileForUpdate(business.id, tx);

      if (dto.quoteExpiresAt && now.getTime() > new Date(dto.quoteExpiresAt).getTime()) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_PRICING_EXPIRED,
          'Wholesale price quote has expired; please refresh pricing before checkout',
        );
      }

      // Re-fetch after row lock
      const lockedBusiness = await tx.businessProfile.findUniqueOrThrow({
        where: { id: business.id },
        include: { defaultDeliveryAddress: true },
      });
      this.accessPolicy.assertApprovedActiveBusinessForPurchasing(lockedBusiness);

      if (dto.idempotencyKey) {
        const existingOrder = await tx.customerOrder.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: {
            items: true,
            addressSnapshot: true,
            fulfilment: true,
          },
        });
        if (existingOrder) {
          if (
            existingOrder.businessProfileId === lockedBusiness.id &&
            existingOrder.orderChannel === OrderChannel.B2B
          ) {
            return { order: existingOrder, created: false };
          }
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
            'Idempotency key conflicts with another order',
          );
        }
      }

      const globalConfig = await this.repository.getOrCreateCommerceConfiguration(tx);
      const assignment = await tx.businessPricingAssignment.findFirst({
        where: {
          businessProfileId: lockedBusiness.id,
          isActive: true,
          approvalStatus: ApprovalStatus.APPROVED,
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        },
        include: { pricingTier: true },
        orderBy: { createdAt: 'desc' },
      });

      const activeCart = await tx.cart.findFirst({
        where: {
          customerId: lockedBusiness.customerId,
          orderChannel: OrderChannel.B2B,
          businessProfileId: lockedBusiness.id,
          status: CartStatus.ACTIVE,
        },
        include: { items: true },
      });

      const requestedItems = dto.items?.length
        ? dto.items
        : (activeCart?.items.map((ci) => ({
            productVariantId: ci.productVariantId,
            quantity: ci.quantity,
            unitPricePaise: undefined,
          })) ?? []);

      if (requestedItems.length === 0) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          'No items present for B2B checkout',
        );
      }

      // Deduplicate variant check
      const seenVariantIds = new Set<string>();
      for (const reqItem of requestedItems) {
        if (seenVariantIds.has(reqItem.productVariantId)) {
          throw new BusinessException(
            HttpStatus.BAD_REQUEST,
            BUSINESS_ERROR_CODES.BUSINESS_REQUEST_INVALID,
            'Duplicate productVariantId entries are not allowed in checkout payload',
          );
        }
        seenVariantIds.add(reqItem.productVariantId);
      }

      const tierEffective = Boolean(
        assignment &&
        assignment.pricingTier.isActive &&
        this.pricingService.isEffectiveAt(
          assignment.pricingTier.effectiveFrom,
          assignment.pricingTier.effectiveTo,
          now,
        ),
      );
      const allowFallback =
        lockedBusiness.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;

      const variants = await tx.productVariant.findMany({
        where: { id: { in: requestedItems.map((i) => i.productVariantId) } },
        include: {
          product: true,
          businessCommercialControl: true,
          businessPriceTiers: assignment
            ? {
                where: {
                  pricingTierId: assignment.pricingTierId,
                  approvalStatus: ApprovalStatus.APPROVED,
                  isActive: true,
                },
              }
            : false,
        },
      });
      const variantMap = new Map(variants.map((v) => [v.id, v]));

      let productSubtotalPaise = 0;
      const preparedOrderItems: Array<{
        productVariantId: string;
        skuSnapshot: string;
        productNameSnapshot: string;
        variantNameSnapshot: string;
        packageSizeSnapshot: string;
        unitSellingPricePaise: number;
        quantity: number;
        lineSubtotalPaise: number;
        finalLineTotalPaise: number;
        businessVariantPriceTierId: string | null;
        pricingSource: string;
        productSnapshot: Prisma.InputJsonValue;
      }> = [];

      for (const reqItem of requestedItems) {
        const variant = variantMap.get(reqItem.productVariantId);
        if (
          !variant ||
          !variant.isActive ||
          variant.product.publicationStatus !== PublicationStatus.PUBLISHED ||
          variant.product.productStatus !== ProductStatus.ACTIVE
        ) {
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
            'One or more requested product variants are inactive or unavailable',
          );
        }

        if (
          variant.businessCommercialControl?.isB2bOrderable === false ||
          !this.isCategoryAllowedForBusiness(
            variant.product.categoryId,
            lockedBusiness,
            globalConfig,
          )
        ) {
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
            `SKU ${variant.sku} is restricted for this business account`,
          );
        }

        const moq = variant.businessCommercialControl?.minOrderQuantity ?? 1;
        const maxQty =
          variant.businessCommercialControl?.maxOrderQuantity ??
          lockedBusiness.maxOrderQuantity ??
          globalConfig.defaultMaxOrderQuantity ??
          null;

        const resolved = this.pricingService.resolveVariantPriceForQuantity({
          quantity: reqItem.quantity,
          rules: variant.businessPriceTiers ?? [],
          now,
          tierIsActiveAndEffective: tierEffective,
          retailUnitPricePaise: variant.sellingPricePaise,
          currency: variant.currency,
          allowRetailFallback: allowFallback,
          minOrderQuantity: moq,
          maxOrderQuantity: maxQty,
        });

        // Reject tampered client unit prices
        if (
          reqItem.unitPricePaise !== undefined &&
          reqItem.unitPricePaise !== resolved.unitPricePaise
        ) {
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
            `Submitted unit price for SKU ${variant.sku} does not match authoritative wholesale pricing`,
          );
        }

        productSubtotalPaise += resolved.lineTotalPaise;
        preparedOrderItems.push({
          productVariantId: variant.id,
          skuSnapshot: variant.sku,
          productNameSnapshot: variant.product.name,
          variantNameSnapshot: variant.variantName,
          packageSizeSnapshot: `${variant.packageQuantity} ${variant.packageUnit}`,
          unitSellingPricePaise: resolved.unitPricePaise,
          quantity: reqItem.quantity,
          lineSubtotalPaise: resolved.lineTotalPaise,
          finalLineTotalPaise: resolved.lineTotalPaise,
          businessVariantPriceTierId: resolved.pricingRuleId,
          pricingSource: resolved.pricingSource,
          productSnapshot: {
            productId: variant.product.id,
            categoryId: variant.product.categoryId,
            weightGrams: variant.weightGrams,
            packageQuantity: variant.packageQuantity,
            packageUnit: variant.packageUnit,
            pricingTierCode: assignment?.pricingTier.tierCode ?? null,
            pricingRuleId: resolved.pricingRuleId,
            pricingSource: resolved.pricingSource,
          },
        });
      }

      const effectiveMinOrderValue =
        lockedBusiness.minOrderValuePaise ?? globalConfig.defaultMinOrderValuePaise ?? 0;
      if (effectiveMinOrderValue > 0 && productSubtotalPaise < effectiveMinOrderValue) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_MINIMUM_ORDER_NOT_MET,
          `Order subtotal ${productSubtotalPaise} paise does not meet minimum B2B order value ${effectiveMinOrderValue} paise`,
        );
      }

      if (
        dto.quotedSubtotalPaise !== undefined &&
        dto.quotedSubtotalPaise !== productSubtotalPaise
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_PRICE_CHANGED,
          'Wholesale pricing has changed since your last quote; please review updated totals',
        );
      }

      if (dto.expectedTotalPaise !== undefined && dto.expectedTotalPaise !== productSubtotalPaise) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          'Submitted order total does not match authoritative server calculation',
        );
      }

      // Resolve delivery / billing address & check postal restriction
      const fulfilmentType = dto.fulfilmentType ?? FulfilmentType.HOME_DELIVERY;
      let deliveryAddr = {
        recipientName: lockedBusiness.contactPersonName,
        mobileNumber: lockedBusiness.contactPhone,
        addressLine1: lockedBusiness.businessAddressLine1,
        addressLine2: lockedBusiness.businessAddressLine2,
        landmark: null as string | null,
        city: lockedBusiness.city,
        state: lockedBusiness.state,
        pinCode: lockedBusiness.pinCode,
        country: lockedBusiness.country,
        addressType: OrderAddressType.OFFICE as OrderAddressType,
      };

      let pickupWarehouseSnapshot: Prisma.InputJsonValue | undefined;
      let pickupWarehouseId: string | null = null;

      if (fulfilmentType === FulfilmentType.COMPANY_PICKUP && dto.pickupWarehouseId) {
        const wh = await tx.warehouse.findUnique({ where: { id: dto.pickupWarehouseId } });
        if (!wh || wh.status !== WarehouseStatus.ACTIVE) {
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
            'Selected pickup warehouse is inactive or unavailable',
          );
        }
        pickupWarehouseId = wh.id;
        pickupWarehouseSnapshot = {
          warehouseId: wh.id,
          warehouseCode: wh.warehouseCode,
          name: wh.name,
          address: wh.address,
          city: wh.city,
          state: wh.state,
          pinCode: wh.pinCode,
        };
      } else {
        const selectedAddrId = dto.addressId ?? lockedBusiness.defaultDeliveryAddressId;
        if (selectedAddrId) {
          const savedAddr = await tx.customerAddress.findFirst({
            where: { id: selectedAddrId, customerId: lockedBusiness.customerId },
          });
          if (!savedAddr) {
            throw new BusinessException(
              HttpStatus.NOT_FOUND,
              BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
              'Selected delivery address could not be found',
            );
          }
          deliveryAddr = {
            recipientName: savedAddr.recipientName,
            mobileNumber: savedAddr.recipientPhone,
            addressLine1: savedAddr.addressLine1,
            addressLine2: savedAddr.addressLine2,
            landmark: savedAddr.landmark,
            city: savedAddr.city,
            state: savedAddr.state,
            pinCode: savedAddr.pinCode,
            country: savedAddr.country,
            addressType: OrderAddressType.SHIPPING,
          };
        }

        if (
          lockedBusiness.allowedPostalCodes.length > 0 &&
          !lockedBusiness.allowedPostalCodes.includes(deliveryAddr.pinCode)
        ) {
          throw new BusinessException(
            HttpStatus.CONFLICT,
            BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
            `Delivery postal code ${deliveryAddr.pinCode} is outside configured business delivery restrictions`,
          );
        }
      }

      const businessSnapshot: Prisma.InputJsonValue = {
        businessProfileId: lockedBusiness.id,
        legalBusinessName: lockedBusiness.businessName,
        displayName: lockedBusiness.displayName,
        businessType: lockedBusiness.businessType,
        businessCategoryCode: lockedBusiness.businessCategoryCode,
        gstin: lockedBusiness.gstin,
        gstinVerified: Boolean(lockedBusiness.gstinVerified),
        gstRegistrationType: lockedBusiness.gstRegistrationType,
        billingAddress: {
          addressLine1: lockedBusiness.billingAddressLine1 ?? lockedBusiness.businessAddressLine1,
          addressLine2: lockedBusiness.billingAddressLine2 ?? lockedBusiness.businessAddressLine2,
          city: lockedBusiness.billingCity ?? lockedBusiness.city,
          state: lockedBusiness.billingState ?? lockedBusiness.state,
          pinCode: lockedBusiness.billingPinCode ?? lockedBusiness.pinCode,
          country: lockedBusiness.billingCountry ?? lockedBusiness.country,
        },
        pricingTierId: assignment?.pricingTier.id ?? null,
        pricingTierCode: assignment?.pricingTier.tierCode ?? null,
        pricingTierName: assignment?.pricingTier.tierName ?? null,
        requiresAdvancePayment: true,
      };

      const activeCouponCode = !dto.items?.length ? activeCart?.appliedCouponCode : null;
      const b2bPromoEval = this.promotionService
        ? await this.promotionService.evaluateForItems({
            now,
            orderChannel: 'B2B',
            customerId: lockedBusiness.customerId,
            businessContext: {
              businessProfileId: lockedBusiness.id,
              isApprovedActive: true,
              pricingTierId: assignment?.pricingTierId ?? null,
              hasWholesalePricingApplied: preparedOrderItems.some(
                (i) => i.pricingSource === 'WHOLESALE_TIER',
              ),
            },
            items: preparedOrderItems.map((pi) => {
              const snap = pi.productSnapshot as { productId: string; categoryId: string };
              return {
                lineKey: pi.productVariantId,
                productId: snap.productId,
                productVariantId: pi.productVariantId,
                categoryId: snap.categoryId,
                sku: pi.skuSnapshot,
                productName: pi.productNameSnapshot,
                variantName: pi.variantNameSnapshot,
                quantity: pi.quantity,
                authoritativeUnitPricePaise: pi.unitSellingPricePaise,
                isWholesalePriced: pi.pricingSource === 'WHOLESALE_TIER',
                availableStock: Number.MAX_SAFE_INTEGER,
              };
            }),
            appliedCouponCode: activeCouponCode,
            strictCouponValidation: Boolean(activeCouponCode),
            tx,
          })
        : null;

      const b2bDiscountPaise = b2bPromoEval?.totalDiscountPaise ?? 0;
      const b2bPayablePaise = Math.max(0, productSubtotalPaise - b2bDiscountPaise);
      const promoLineMap = new Map(
        (b2bPromoEval?.lines ?? []).map((l) => [l.productVariantId, l]),
      );

      const finalOrderItems = preparedOrderItems.map((pi) => {
        const promoLine = promoLineMap.get(pi.productVariantId);
        return {
          ...pi,
          originalUnitPricePaise: pi.unitSellingPricePaise,
          discountAllocationPaise: promoLine?.totalDiscountPaise ?? 0,
          orderLevelDiscountAllocationPaise: promoLine?.orderLevelDiscountAllocationPaise ?? 0,
          finalLineTotalPaise: promoLine ? promoLine.finalLineTotalPaise : pi.finalLineTotalPaise,
          appliedPromotionId: promoLine?.appliedPromotionId ?? null,
          appliedCampaignId: promoLine?.appliedCampaignId ?? null,
          appliedCouponId: promoLine?.appliedCouponId ?? null,
          discountTypeSnapshot: promoLine?.discountTypeSnapshot ?? null,
          promotionDescriptionSnapshot: promoLine?.promotionDescriptionSnapshot ?? null,
          isPromotionalFreeItem: promoLine?.isPromotionalFreeItem ?? false,
        };
      });

      const orderNumber = `KISAN-B2B-${Date.now().toString().slice(-8)}-${randomBytes(2).toString('hex').toUpperCase()}`;

      const createdOrder = await tx.customerOrder.create({
        data: {
          orderNumber,
          idempotencyKey: dto.idempotencyKey ?? null,
          sourceCartId: !dto.items?.length && activeCart ? activeCart.id : null,
          customerId: lockedBusiness.customerId,
          orderChannel: OrderChannel.B2B,
          businessProfileId: lockedBusiness.id,
          businessOrderSnapshot: businessSnapshot,
          appliedCouponCodeSnapshot: b2bPromoEval?.appliedCouponCode ?? null,
          appliedPromotionSnapshot: b2bPromoEval
            ? ({
                appliedPromotions: b2bPromoEval.appliedPromotions,
                evaluatedAt: now.toISOString(),
              } as unknown as Prisma.InputJsonValue)
            : undefined,
          orderType: OrderType.DAILY,
          orderStatus: OrderStatus.PENDING_PAYMENT,
          currency: 'INR',
          productSubtotalPaise,
          discountAmountPaise: b2bDiscountPaise,
          promotionSavingsPaise: b2bDiscountPaise,
          taxAmountPaise: 0,
          packagingFeePaise: 0,
          deliveryFeePaise: 0,
          totalPayablePaise: b2bPayablePaise,
          customerNote: dto.customerNote?.trim() || null,
          items: { create: finalOrderItems },
          addressSnapshot: { create: deliveryAddr },
          statusHistory: {
            create: {
              previousStatus: null,
              newStatus: OrderStatus.PENDING_PAYMENT,
              statusReason: 'B2B wholesale order created awaiting advance online payment',
              actorType: OrderStatusActorType.CUSTOMER,
              actorUserId: actor.userId,
              metadata: {
                businessProfileId: lockedBusiness.id,
                orderChannel: OrderChannel.B2B,
                selectedPaymentMethod: dto.paymentMethod ?? null,
              },
            },
          },
          fulfilment: {
            create: {
              fulfilmentType,
              fulfilmentStatus: OrderFulfilmentStatus.PENDING,
              ...(pickupWarehouseId ? { pickupWarehouseId } : {}),
              ...(pickupWarehouseSnapshot
                ? { pickupLocationSnapshot: pickupWarehouseSnapshot }
                : {}),
            },
          },
        },
        include: {
          items: true,
          addressSnapshot: true,
          fulfilment: true,
        },
      });

      // Reserve FEFO sellable stock atomically (prevents concurrent overselling!)
      await this.repository.reserveSellableStockForOrder(
        {
          orderId: createdOrder.id,
          items: preparedOrderItems.map((i) => ({
            productVariantId: i.productVariantId,
            skuSnapshot: i.skuSnapshot,
            quantity: i.quantity,
          })),
          now,
        },
        tx,
      );

      if (b2bPromoEval && b2bPromoEval.appliedPromotions.length > 0) {
        await this.promotionUsageService?.reserveUsagesForOrder(
          {
            orderId: createdOrder.id,
            cartId: !dto.items?.length && activeCart ? activeCart.id : null,
            customerId: lockedBusiness.customerId,
            businessProfileId: lockedBusiness.id,
            appliedPromotions: b2bPromoEval.appliedPromotions,
            actorUserId: actor.userId,
            idempotencyKey: dto.idempotencyKey ?? createdOrder.id,
            correlationId,
          },
          tx,
        );
      }

      if (!dto.items?.length && activeCart) {
        await tx.cart.update({
          where: { id: activeCart.id },
          data: { status: CartStatus.CONVERTED },
        });
      }

      await this.repository.recordAuditEvent(
        {
          businessProfileId: lockedBusiness.id,
          orderId: createdOrder.id,
          pricingTierId: assignment?.pricingTier.id ?? null,
          eventType: BusinessAuditEventType.ORDER_CREATED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: {
            orderNumber: createdOrder.orderNumber,
            totalPayablePaise: createdOrder.totalPayablePaise,
            itemCount: createdOrder.items.length,
          },
        },
        tx,
      );

      return {
        order: createdOrder,
        businessCustomerId: lockedBusiness.customerId,
        businessName: lockedBusiness.businessName,
        created: true,
      };
    });

    if (
      result.created &&
      'businessCustomerId' in result &&
      result.businessCustomerId &&
      result.businessName
    ) {
      await this.notificationService.notifyBusinessCustomer({
        trigger: 'BUSINESS_ORDER_CREATED',
        dedupKey: `biz_order_created_${result.order.id}`,
        customerId: result.businessCustomerId,
        businessName: result.businessName,
        orderNumber: result.order.orderNumber,
        correlationId,
      });
    }

    return {
      orderId: result.order.id,
      orderNumber: result.order.orderNumber,
      orderChannel: result.order.orderChannel,
      businessProfileId: result.order.businessProfileId,
      orderStatus: result.order.orderStatus,
      requiresAdvancePayment: true,
      currency: result.order.currency,
      productSubtotalPaise: result.order.productSubtotalPaise,
      totalPayablePaise: result.order.totalPayablePaise,
      businessOrderSnapshot: result.order.businessOrderSnapshot,
      items: result.order.items,
      addressSnapshot: result.order.addressSnapshot,
      created: result.created,
      createdAt: result.order.createdAt.toISOString(),
    };
  }

  async listBusinessOrders(actor: AuthenticatedActor, query: ListBusinessOrdersQueryDto) {
    this.accessPolicy.assertCustomerActor(actor);

    const resolvedAccess = await this.repository.resolveCustomerAccessibleBusiness(
      actor,
      'orders.read',
    );
    const business = resolvedAccess?.business ?? null;
    if (!business) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Business profile could not be found',
      );
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.CustomerOrderWhereInput = {
      businessProfileId: business.id,
      customerId: business.customerId,
      orderChannel: OrderChannel.B2B,
    };

    const [total, orders] = await Promise.all([
      this.prisma.customerOrder.count({ where }),
      this.prisma.customerOrder.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: orders.map((o) => ({
        orderId: o.id,
        orderNumber: o.orderNumber,
        orderChannel: o.orderChannel,
        orderStatus: o.orderStatus,
        currency: o.currency,
        productSubtotalPaise: o.productSubtotalPaise,
        totalPayablePaise: o.totalPayablePaise,
        createdAt: o.createdAt.toISOString(),
        confirmedAt: o.confirmedAt ? o.confirmedAt.toISOString() : null,
      })),
      total,
      page,
      limit,
    };
  }

  async getBusinessOrderDetails(actor: AuthenticatedActor, orderId: string) {
    this.accessPolicy.assertCustomerActor(actor);

    const resolvedAccess = await this.repository.resolveCustomerAccessibleBusiness(
      actor,
      'orders.read',
    );
    const business = resolvedAccess?.business ?? null;
    if (!business) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_ORDER_NOT_FOUND,
        'Business order could not be found',
      );
    }

    // Historical orders remain accessible even after suspension (Rule 11), strictly owned by this business!
    const order = await this.prisma.customerOrder.findFirst({
      where: {
        id: orderId,
        businessProfileId: business.id,
        customerId: business.customerId,
        orderChannel: OrderChannel.B2B,
      },
      include: {
        items: true,
        addressSnapshot: true,
        payments: {
          select: {
            id: true,
            paymentReference: true,
            status: true,
            paymentMethod: true,
            expectedAmountPaise: true,
            capturedAmountPaise: true,
            completedAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        fulfilment: true,
        deliveryFulfilment: {
          select: {
            id: true,
            fulfilmentType: true,
            status: true,
            deliveryChargePaise: true,
            scheduledDate: true,
            completedAt: true,
          },
        },
        invoices: {
          select: {
            id: true,
            invoiceNumber: true,
            invoiceType: true,
            status: true,
            buyerGstin: true,
            buyerGstinVerified: true,
            grandTotalPaise: true,
            issuedAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        creditNotes: {
          select: {
            id: true,
            creditNoteNumber: true,
            creditNoteType: true,
            status: true,
            totalCreditNoteAmountPaise: true,
            issuedAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!order) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_ORDER_NOT_FOUND,
        'Business order could not be found',
      );
    }

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      orderChannel: order.orderChannel,
      businessProfileId: order.businessProfileId,
      orderStatus: order.orderStatus,
      currency: order.currency,
      productSubtotalPaise: order.productSubtotalPaise,
      totalPayablePaise: order.totalPayablePaise,
      businessOrderSnapshot: order.businessOrderSnapshot,
      items: order.items,
      addressSnapshot: order.addressSnapshot,
      payments: order.payments,
      fulfilment: order.deliveryFulfilment ?? order.fulfilment,
      invoices: order.invoices,
      creditNotes: order.creditNotes,
      createdAt: order.createdAt.toISOString(),
      confirmedAt: order.confirmedAt ? order.confirmedAt.toISOString() : null,
    };
  }

  async reorderBusinessOrder(actor: AuthenticatedActor, orderId: string, correlationId?: string) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const resolvedAccess = await this.repository.resolveCustomerAccessibleBusiness(
      actor,
      'orders.manage',
    );
    const business = resolvedAccess?.business ?? null;
    if (!business) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_ORDER_NOT_FOUND,
        'Business order could not be found',
      );
    }

    const originalOrder = await this.prisma.customerOrder.findFirst({
      where: {
        id: orderId,
        businessProfileId: business.id,
        customerId: business.customerId,
        orderChannel: OrderChannel.B2B,
      },
      include: { items: true },
    });
    if (!originalOrder) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_ORDER_NOT_FOUND,
        'Business order could not be found',
      );
    }

    this.accessPolicy.assertApprovedActiveBusinessForPurchasing(business);

    const { assignment, globalConfig } = await this.loadPurchasingContext(
      actor,
      now,
      'orders.manage',
    );
    const tierEffective = Boolean(
      assignment &&
      assignment.pricingTier.isActive &&
      this.pricingService.isEffectiveAt(
        assignment.pricingTier.effectiveFrom,
        assignment.pricingTier.effectiveTo,
        now,
      ),
    );
    const allowFallback =
      business.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;

    const variantIds = originalOrder.items
      .map((i) => i.productVariantId)
      .filter((id): id is string => Boolean(id));
    if (variantIds.length !== originalOrder.items.length) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
        'One or more originally ordered products are no longer available',
      );
    }

    const [variants, stockMap] = await Promise.all([
      this.prisma.productVariant.findMany({
        where: { id: { in: variantIds } },
        include: {
          product: true,
          businessCommercialControl: true,
          businessPriceTiers: assignment
            ? {
                where: {
                  pricingTierId: assignment.pricingTierId,
                  approvalStatus: ApprovalStatus.APPROVED,
                  isActive: true,
                },
              }
            : false,
        },
      }),
      this.repository.getSellableStockByVariantIds(variantIds, now),
    ]);

    const variantMap = new Map(variants.map((v) => [v.id, v]));
    const recalculatedLines: Array<{
      productVariantId: string;
      sku: string;
      quantity: number;
      unitPricePaise: number;
      lineTotalPaise: number;
      pricingRuleId: string | null;
      pricingSource: 'WHOLESALE_TIER' | 'RETAIL_FALLBACK';
    }> = [];

    for (const origItem of originalOrder.items) {
      const variant = variantMap.get(origItem.productVariantId!);
      if (
        !variant ||
        !variant.isActive ||
        variant.product.publicationStatus !== PublicationStatus.PUBLISHED ||
        variant.product.productStatus !== ProductStatus.ACTIVE
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          `Product variant ${origItem.skuSnapshot} is no longer active or available`,
        );
      }

      if (
        variant.businessCommercialControl?.isB2bOrderable === false ||
        !this.isCategoryAllowedForBusiness(variant.product.categoryId, business, globalConfig)
      ) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
          `Product variant ${variant.sku} is no longer orderable for your business`,
        );
      }

      const available = stockMap.get(variant.id) ?? 0;
      if (available < origItem.quantity) {
        throw new BusinessException(
          HttpStatus.CONFLICT,
          BUSINESS_ERROR_CODES.BUSINESS_INSUFFICIENT_STOCK,
          `Insufficient available inventory to reorder ${variant.sku}`,
        );
      }

      const moq = variant.businessCommercialControl?.minOrderQuantity ?? 1;
      const maxQty =
        variant.businessCommercialControl?.maxOrderQuantity ??
        business.maxOrderQuantity ??
        globalConfig.defaultMaxOrderQuantity ??
        null;

      const resolved = this.pricingService.resolveVariantPriceForQuantity({
        quantity: origItem.quantity,
        rules: variant.businessPriceTiers ?? [],
        now,
        tierIsActiveAndEffective: tierEffective,
        retailUnitPricePaise: variant.sellingPricePaise,
        currency: variant.currency,
        allowRetailFallback: allowFallback,
        minOrderQuantity: moq,
        maxOrderQuantity: maxQty,
      });

      recalculatedLines.push({
        productVariantId: variant.id,
        sku: variant.sku,
        quantity: origItem.quantity,
        unitPricePaise: resolved.unitPricePaise,
        lineTotalPaise: resolved.lineTotalPaise,
        pricingRuleId: resolved.pricingRuleId,
        pricingSource: resolved.pricingSource,
      });
    }

    const cartId = await this.repository.runInTransaction(async (tx) => {
      let cart = await tx.cart.findFirst({
        where: {
          customerId: business.customerId,
          orderChannel: OrderChannel.B2B,
          businessProfileId: business.id,
          status: CartStatus.ACTIVE,
        },
      });
      if (!cart) {
        cart = await tx.cart.create({
          data: {
            customerId: business.customerId,
            orderChannel: OrderChannel.B2B,
            businessProfileId: business.id,
            status: CartStatus.ACTIVE,
          },
        });
      }

      for (const line of recalculatedLines) {
        await tx.cartItem.upsert({
          where: {
            cartId_productVariantId: {
              cartId: cart.id,
              productVariantId: line.productVariantId,
            },
          },
          update: {
            quantity: line.quantity,
            quotedUnitPricePaise: line.unitPricePaise,
            pricingRuleId: line.pricingRuleId,
          },
          create: {
            cartId: cart.id,
            productVariantId: line.productVariantId,
            quantity: line.quantity,
            quotedUnitPricePaise: line.unitPricePaise,
            pricingRuleId: line.pricingRuleId,
          },
        });
      }

      await this.repository.recordAuditEvent(
        {
          businessProfileId: business.id,
          orderId: originalOrder.id,
          eventType: BusinessAuditEventType.ORDER_REORDERED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: {
            reorderedFromOrderNumber: originalOrder.orderNumber,
            targetCartId: cart.id,
            recalculatedSubtotalPaise: recalculatedLines.reduce(
              (acc, l) => acc + l.lineTotalPaise,
              0,
            ),
          },
        },
        tx,
      );

      return cart.id;
    });

    const refreshedCart = await this.getOwnBusinessCart(actor);
    return {
      sourceOrderId: originalOrder.id,
      sourceOrderNumber: originalOrder.orderNumber,
      cartId,
      recalculatedItems: recalculatedLines,
      cart: refreshedCart,
    };
  }

  async getOrderInvoice(actor: AuthenticatedActor, orderId: string) {
    this.accessPolicy.assertCustomerActor(actor);

    const business = await this.assertBusinessOrderAccess(actor, orderId);
    return this.invoiceService.getCustomerOrderInvoice(
      { ...actor, customerId: business.customerId },
      orderId,
    );
  }

  async downloadOrderInvoicePdf(
    actor: AuthenticatedActor,
    orderId: string,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);

    const business = await this.assertBusinessOrderAccess(actor, orderId);
    return this.invoiceService.downloadCustomerOrderInvoicePdf(
      { ...actor, customerId: business.customerId },
      orderId,
      correlationId,
    );
  }

  async getOrderRefunds(actor: AuthenticatedActor, orderId: string) {
    this.accessPolicy.assertCustomerActor(actor);

    await this.assertBusinessOrderAccess(actor, orderId);
    const refunds = await this.prisma.refund.findMany({
      where: { orderId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        refundReference: true,
        amountPaise: true,
        currency: true,
        status: true,
        reason: true,
        safeFailureMessage: true,
        createdAt: true,
        completedAt: true,
      },
    });

    return {
      orderId,
      refunds: refunds.map((r) => ({
        refundId: r.id,
        refundReference: r.refundReference,
        amountPaise: r.amountPaise,
        currency: r.currency,
        status: r.status,
        reason: r.reason,
        safeFailureMessage: r.safeFailureMessage,
        createdAt: r.createdAt.toISOString(),
        completedAt: r.completedAt ? r.completedAt.toISOString() : null,
      })),
    };
  }

  async getOrderCreditNotes(actor: AuthenticatedActor, orderId: string) {
    this.accessPolicy.assertCustomerActor(actor);

    const business = await this.assertBusinessOrderAccess(actor, orderId);
    return this.creditNoteService.getCustomerOrderCreditNotes(
      { ...actor, customerId: business.customerId },
      orderId,
    );
  }

  private async assertBusinessOrderAccess(
    actor: Extract<AuthenticatedActor, { kind: 'CUSTOMER' }>,
    orderId: string,
  ) {
    const resolvedAccess = await this.repository.resolveCustomerAccessibleBusiness(
      actor,
      'orders.read',
    );
    const business = resolvedAccess?.business ?? null;
    if (!business) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_ORDER_NOT_FOUND,
        'Business order could not be found',
      );
    }

    const order = await this.prisma.customerOrder.findFirst({
      where: {
        id: orderId,
        businessProfileId: business.id,
        customerId: business.customerId,
        orderChannel: OrderChannel.B2B,
      },
      select: { id: true },
    });
    if (!order) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_ORDER_NOT_FOUND,
        'Business order could not be found',
      );
    }

    return business;
  }

  private async upsertCartLineItem(
    actor: Extract<AuthenticatedActor, { kind: 'CUSTOMER' }>,
    variantId: string,
    quantity: number,
    correlationId?: string,
  ) {
    const now = new Date();
    const { business, assignment, globalConfig } = await this.loadPurchasingContext(
      actor,
      now,
      'orders.manage',
    );

    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: {
        product: true,
        businessCommercialControl: true,
        businessPriceTiers: assignment
          ? {
              where: {
                pricingTierId: assignment.pricingTierId,
                approvalStatus: ApprovalStatus.APPROVED,
                isActive: true,
              },
            }
          : false,
      },
    });

    if (
      !variant ||
      !variant.isActive ||
      variant.product.publicationStatus !== PublicationStatus.PUBLISHED ||
      variant.product.productStatus !== ProductStatus.ACTIVE
    ) {
      throw new BusinessException(
        HttpStatus.NOT_FOUND,
        BUSINESS_ERROR_CODES.BUSINESS_PROFILE_NOT_FOUND,
        'Product variant could not be found or is inactive',
      );
    }

    if (
      variant.businessCommercialControl?.isB2bOrderable === false ||
      !this.isCategoryAllowedForBusiness(variant.product.categoryId, business, globalConfig)
    ) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_CHECKOUT_INVALID,
        'This product variant is not permitted for your business account',
      );
    }

    const moq = variant.businessCommercialControl?.minOrderQuantity ?? 1;
    const maxQty =
      variant.businessCommercialControl?.maxOrderQuantity ??
      business.maxOrderQuantity ??
      globalConfig.defaultMaxOrderQuantity ??
      null;
    const tierEffective = Boolean(
      assignment &&
      assignment.pricingTier.isActive &&
      this.pricingService.isEffectiveAt(
        assignment.pricingTier.effectiveFrom,
        assignment.pricingTier.effectiveTo,
        now,
      ),
    );
    const allowFallback =
      business.allowRetailPriceFallback || globalConfig.allowRetailPriceFallbackDefault;

    const resolved = this.pricingService.resolveVariantPriceForQuantity({
      quantity,
      rules: variant.businessPriceTiers ?? [],
      now,
      tierIsActiveAndEffective: tierEffective,
      retailUnitPricePaise: variant.sellingPricePaise,
      currency: variant.currency,
      allowRetailFallback: allowFallback,
      minOrderQuantity: moq,
      maxOrderQuantity: maxQty,
    });

    const stockMap = await this.repository.getSellableStockByVariantIds([variant.id], now);
    const available = stockMap.get(variant.id) ?? 0;
    if (available < quantity) {
      throw new BusinessException(
        HttpStatus.CONFLICT,
        BUSINESS_ERROR_CODES.BUSINESS_INSUFFICIENT_STOCK,
        `Insufficient available stock for SKU ${variant.sku} (available: ${available})`,
      );
    }

    await this.repository.runInTransaction(async (tx) => {
      let cart = await tx.cart.findFirst({
        where: {
          customerId: business.customerId,
          orderChannel: OrderChannel.B2B,
          businessProfileId: business.id,
          status: CartStatus.ACTIVE,
        },
      });
      if (!cart) {
        cart = await tx.cart.create({
          data: {
            customerId: business.customerId,
            orderChannel: OrderChannel.B2B,
            businessProfileId: business.id,
            status: CartStatus.ACTIVE,
          },
        });
      }

      await tx.cartItem.upsert({
        where: {
          cartId_productVariantId: { cartId: cart.id, productVariantId: variant.id },
        },
        update: {
          quantity,
          quotedUnitPricePaise: resolved.unitPricePaise,
          pricingRuleId: resolved.pricingRuleId,
        },
        create: {
          cartId: cart.id,
          productVariantId: variant.id,
          quantity,
          quotedUnitPricePaise: resolved.unitPricePaise,
          pricingRuleId: resolved.pricingRuleId,
        },
      });

      await this.repository.recordAuditEvent(
        {
          businessProfileId: business.id,
          eventType: BusinessAuditEventType.CART_UPDATED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: {
            cartId: cart.id,
            productVariantId: variant.id,
            quantity,
            unitPricePaise: resolved.unitPricePaise,
          },
        },
        tx,
      );
    });

    return this.getOwnBusinessCart(actor);
  }

  private async loadPurchasingContext(
    actor: Extract<AuthenticatedActor, { kind: 'CUSTOMER' }>,
    now: Date,
    requiredMembershipPermission = 'catalogue.read',
  ) {
    const resolved = await this.repository.resolveCustomerAccessibleBusiness(
      actor,
      requiredMembershipPermission,
    );
    const business = resolved?.business ?? null;
    this.accessPolicy.assertApprovedActiveBusinessForPurchasing(business);

    const [globalConfig, assignment] = await Promise.all([
      this.repository.getOrCreateCommerceConfiguration(),
      this.prisma.businessPricingAssignment.findFirst({
        where: {
          businessProfileId: business.id,
          isActive: true,
          approvalStatus: ApprovalStatus.APPROVED,
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        },
        include: { pricingTier: true },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return { business, assignment, globalConfig };
  }

  private isCategoryAllowedForBusiness(
    categoryId: string,
    business: { allowedCategoryIds: string[]; restrictedCategoryIds: string[] },
    globalConfig: { allowedCategoryIdsGlobal: string[] },
  ): boolean {
    if (business.restrictedCategoryIds.includes(categoryId)) {
      return false;
    }
    const allowed =
      business.allowedCategoryIds.length > 0
        ? business.allowedCategoryIds
        : globalConfig.allowedCategoryIdsGlobal;
    if (allowed.length > 0 && !allowed.includes(categoryId)) {
      return false;
    }
    return true;
  }
}
