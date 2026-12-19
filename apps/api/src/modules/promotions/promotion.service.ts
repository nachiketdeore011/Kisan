import { HttpStatus, Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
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
  ReservationStatus,
  WarehouseStatus,
} from '../../generated/prisma/client';
import { BusinessPricingService } from '../business/business-pricing.service';
import { PROMOTION_ERROR_CODES, PromotionException } from './promotion-errors';
import { PromotionAccessPolicy } from './promotion-access.policy';
import {
  PromotionEngineService,
  type PromotionEvaluationLineInput,
  type PromotionEvaluationResult,
} from './promotion-engine.service';
import { PromotionNotificationService } from './promotion-notification.service';
import { PromotionRateLimitService } from './promotion-rate-limit.service';
import { PromotionUsageService } from './promotion-usage.service';
import { PromotionRepository } from './promotion.repository';
import type {
  AddB2cCartItemDto,
  ApplyCouponToCartDto,
  B2cCheckoutDto,
  ValidateCouponDto,
} from './dto/promotion.dto';

@Injectable()
export class PromotionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: PromotionRepository,
    private readonly accessPolicy: PromotionAccessPolicy,
    private readonly engine: PromotionEngineService,
    private readonly usageService: PromotionUsageService,
    private readonly rateLimiter: PromotionRateLimitService,
    private readonly notificationService: PromotionNotificationService,
    private readonly businessPricing: BusinessPricingService,
  ) {}

  async listActivePromotions(actor?: AuthenticatedActor) {
    const now = new Date();
    let eligibleChannel: 'B2C' | 'B2B' = 'B2C';

    if (actor?.kind === 'CUSTOMER') {
      const biz = await this.prisma.businessProfile.findUnique({
        where: { customerId: actor.customerId },
        select: { verificationStatus: true, accountStatus: true },
      });
      if (biz?.verificationStatus === 'APPROVED' && biz.accountStatus === 'ACTIVE') {
        eligibleChannel = 'B2B';
      }
    }

    const campaigns = await this.prisma.promotionCampaign.findMany({
      where: {
        isCustomerVisible: true,
        approvalStatus: ApprovalStatus.APPROVED,
        status: { in: ['APPROVED', 'SCHEDULED', 'ACTIVE'] },
        startsAt: { lte: now },
        endsAt: { gt: now },
        customerEligibility: {
          in: eligibleChannel === 'B2B' ? ['B2B', 'BOTH'] : ['B2C', 'BOTH'],
        },
      },
      include: {
        coupons: {
          where: {
            isActive: true,
            approvalStatus: ApprovalStatus.APPROVED,
            status: { in: ['APPROVED', 'ACTIVE'] },
            startsAt: { lte: now },
            endsAt: { gt: now },
          },
          select: {
            id: true,
            code: true,
            description: true,
            couponType: true,
            discountValueType: true,
            discountBps: true,
            discountAmountPaise: true,
            minOrderValuePaise: true,
            maxDiscountAmountPaise: true,
            endsAt: true,
          },
        },
      },
      orderBy: [{ priority: 'asc' }, { startsAt: 'asc' }],
    });

    return {
      channel: eligibleChannel,
      items: campaigns.map((c) => ({
        campaignId: c.id,
        campaignCode: c.campaignCode,
        name: c.name,
        customerDescription: c.customerDescription,
        campaignType: c.campaignType,
        customerEligibility: c.customerEligibility,
        isAutomatic: c.isAutomatic,
        startsAt: c.startsAt.toISOString(),
        endsAt: c.endsAt.toISOString(),
        coupons: c.coupons.map((cp) => ({
          couponId: cp.id,
          code: cp.code,
          description: cp.description,
          couponType: cp.couponType,
          discountValueType: cp.discountValueType,
          discountBps: cp.discountBps,
          discountAmountPaise: cp.discountAmountPaise,
          minOrderValuePaise: cp.minOrderValuePaise,
          maxDiscountAmountPaise: cp.maxDiscountAmountPaise,
          endsAt: cp.endsAt.toISOString(),
        })),
      })),
    };
  }

  async validateCoupon(actor: AuthenticatedActor, dto: ValidateCouponDto) {
    this.accessPolicy.assertCustomerActor(actor);
    this.rateLimiter.consumeOrThrow(`promo_validate:${actor.userId}`, 30, 60_000);

    const now = new Date();
    const cart = await this.loadOwnedActiveCart(actor.customerId, dto.cartId);
    if (!cart || cart.items.length === 0) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.CART_NOT_FOUND,
        'Active cart with items is required to validate a coupon',
      );
    }

    const { businessContext, lineInputs } = await this.buildEvaluationInputsForCart(cart, now);
    const coupon = await this.repository.findCouponForEvaluation(
      dto.code,
      actor.customerId,
      businessContext?.businessProfileId ?? null,
    );
    if (!coupon) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.COUPON_NOT_FOUND,
        'Coupon code could not be found',
      );
    }

    const [automaticCampaigns, isFirstOrder] = await Promise.all([
      this.repository.loadActiveAutomaticCampaigns(now, actor.customerId),
      this.repository.isCustomerFirstOrderEligible(actor.customerId, 'NO_CONFIRMED_OR_PAID_ORDERS'),
    ]);

    const evaluation = this.engine.evaluate({
      now,
      orderChannel: cart.orderChannel === OrderChannel.B2B ? 'B2B' : 'B2C',
      customerId: actor.customerId,
      businessContext,
      isFirstOrderEligible: isFirstOrder,
      items: lineInputs,
      automaticCampaigns,
      appliedCoupon: coupon,
      strictCouponValidation: true,
    });

    return {
      valid: evaluation.appliedCouponId === coupon.id,
      code: coupon.code,
      couponId: coupon.id,
      cartId: cart.id,
      orderChannel: cart.orderChannel,
      originalSubtotalPaise: evaluation.originalSubtotalPaise,
      totalDiscountPaise: evaluation.totalDiscountPaise,
      discountedSubtotalPaise: evaluation.discountedSubtotalPaise,
      estimatedPayablePaise: evaluation.estimatedPayablePaise,
      appliedPromotions: evaluation.appliedPromotions,
    };
  }

  async applyCouponToCart(
    actor: AuthenticatedActor,
    dto: ApplyCouponToCartDto,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);
    this.rateLimiter.consumeOrThrow(`promo_apply:${actor.userId}`, 25, 60_000);

    const now = new Date();
    const preferredChannel =
      dto.orderChannel === 'B2B'
        ? OrderChannel.B2B
        : dto.orderChannel === 'B2C'
          ? OrderChannel.B2C
          : undefined;
    const cart = await this.loadOwnedActiveCart(actor.customerId, dto.cartId, preferredChannel);
    if (!cart || cart.items.length === 0) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.CART_NOT_FOUND,
        'Active cart with items could not be found',
      );
    }

    const { businessContext, lineInputs } = await this.buildEvaluationInputsForCart(cart, now);
    const coupon = await this.repository.findCouponForEvaluation(
      dto.code,
      actor.customerId,
      businessContext?.businessProfileId ?? null,
    );
    if (!coupon) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.COUPON_NOT_FOUND,
        'Coupon code could not be found',
      );
    }

    const existingSnapshot = cart.promotionSnapshot as { idempotencyKey?: string } | null;
    if (dto.idempotencyKey && existingSnapshot?.idempotencyKey === dto.idempotencyKey) {
      if (cart.appliedCouponId === coupon.id) {
        return this.getCartPromotions(
          actor,
          cart.orderChannel === OrderChannel.B2B ? 'B2B' : 'B2C',
          cart.id,
        );
      }
      throw new PromotionException(
        HttpStatus.CONFLICT,
        PROMOTION_ERROR_CODES.PROMOTION_IDEMPOTENCY_CONFLICT,
        'Idempotency key reused with a different coupon code',
      );
    }

    if (cart.appliedCouponId && cart.appliedCouponId !== coupon.id) {
      throw new PromotionException(
        HttpStatus.CONFLICT,
        PROMOTION_ERROR_CODES.COUPON_ALREADY_APPLIED,
        `Coupon ${cart.appliedCouponCode ?? ''} is already applied; remove it before applying another coupon`,
      );
    }

    if (cart.appliedCouponId === coupon.id && !dto.idempotencyKey) {
      // Safe deterministic re-evaluation when clicking apply repeatedly on the same coupon
      return this.getCartPromotions(
        actor,
        cart.orderChannel === OrderChannel.B2B ? 'B2B' : 'B2C',
        cart.id,
      );
    }

    const [automaticCampaigns, isFirstOrder] = await Promise.all([
      this.repository.loadActiveAutomaticCampaigns(now, actor.customerId),
      this.repository.isCustomerFirstOrderEligible(actor.customerId, 'NO_CONFIRMED_OR_PAID_ORDERS'),
    ]);

    const evaluation = this.engine.evaluate({
      now,
      orderChannel: cart.orderChannel === OrderChannel.B2B ? 'B2B' : 'B2C',
      customerId: actor.customerId,
      businessContext,
      isFirstOrderEligible: isFirstOrder,
      items: lineInputs,
      automaticCampaigns,
      appliedCoupon: coupon,
      strictCouponValidation: true,
    });

    await this.repository.runInTransaction(async (tx) => {
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          appliedCouponId: coupon.id,
          appliedCouponCode: coupon.code,
          promotionSnapshot: {
            ...(evaluation as unknown as Record<string, unknown>),
            idempotencyKey: dto.idempotencyKey ?? null,
            evaluatedAt: now.toISOString(),
          } as Prisma.InputJsonValue,
        },
      });

      for (const line of evaluation.lines) {
        await tx.cartItem.update({
          where: { id: line.lineKey },
          data: {
            promotionDiscountPaise: line.totalDiscountPaise,
            appliedPromotionId: line.appliedPromotionId,
            isPromotionalFreeItem: line.isPromotionalFreeItem,
          },
        });
      }

      await this.repository.recordAuditEvent(
        {
          campaignId: coupon.campaignId,
          couponId: coupon.id,
          eventType: 'COUPON_APPLIED_TO_CART',
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId,
          metadata: {
            cartId: cart.id,
            couponCode: coupon.code,
            totalDiscountPaise: evaluation.totalDiscountPaise,
          },
        },
        tx,
      );
    });

    await this.notificationService.notifyTransactionalPromotionEvent({
      trigger: 'COUPON_APPLIED',
      dedupKey: `coupon_applied_${cart.id}_${coupon.id}_${now.getTime()}`,
      customerId: actor.customerId,
      couponCode: coupon.code,
      savingsRupees: (evaluation.totalDiscountPaise / 100).toFixed(2),
      correlationId,
    });

    return {
      cartId: cart.id,
      orderChannel: cart.orderChannel,
      ...evaluation,
    };
  }

  async removeCouponFromCart(
    actor: AuthenticatedActor,
    orderChannel?: 'B2C' | 'B2B',
    cartId?: string,
    correlationId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const preferred =
      orderChannel === 'B2B'
        ? OrderChannel.B2B
        : orderChannel === 'B2C'
          ? OrderChannel.B2C
          : undefined;
    const cart = await this.loadOwnedActiveCart(actor.customerId, cartId, preferred);
    if (!cart) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.CART_NOT_FOUND,
        'Active cart could not be found',
      );
    }

    const removedCode = cart.appliedCouponCode;
    const removedId = cart.appliedCouponId;

    const { businessContext, lineInputs } = await this.buildEvaluationInputsForCart(cart, now);
    const [automaticCampaigns, isFirstOrder] = await Promise.all([
      this.repository.loadActiveAutomaticCampaigns(now, actor.customerId),
      this.repository.isCustomerFirstOrderEligible(actor.customerId, 'NO_CONFIRMED_OR_PAID_ORDERS'),
    ]);

    const evaluation = this.engine.evaluate({
      now,
      orderChannel: cart.orderChannel === OrderChannel.B2B ? 'B2B' : 'B2C',
      customerId: actor.customerId,
      businessContext,
      isFirstOrderEligible: isFirstOrder,
      items: lineInputs,
      automaticCampaigns,
      appliedCoupon: null,
      strictCouponValidation: false,
    });

    await this.repository.runInTransaction(async (tx) => {
      await tx.cart.update({
        where: { id: cart.id },
        data: {
          appliedCouponId: null,
          appliedCouponCode: null,
          promotionSnapshot: {
            ...(evaluation as unknown as Record<string, unknown>),
            evaluatedAt: now.toISOString(),
          } as Prisma.InputJsonValue,
        },
      });

      for (const line of evaluation.lines) {
        await tx.cartItem.update({
          where: { id: line.lineKey },
          data: {
            promotionDiscountPaise: line.totalDiscountPaise,
            appliedPromotionId: line.appliedPromotionId,
            isPromotionalFreeItem: line.isPromotionalFreeItem,
          },
        });
      }

      if (removedId) {
        await this.repository.recordAuditEvent(
          {
            couponId: removedId,
            eventType: 'COUPON_REMOVED_FROM_CART',
            actorType: OrderStatusActorType.CUSTOMER,
            actorUserId: actor.userId,
            correlationId,
            metadata: { cartId: cart.id, couponCode: removedCode },
          },
          tx,
        );
      }
    });

    if (removedCode) {
      await this.notificationService.notifyTransactionalPromotionEvent({
        trigger: 'COUPON_REMOVED',
        dedupKey: `coupon_removed_${cart.id}_${removedCode}_${now.getTime()}`,
        customerId: actor.customerId,
        couponCode: removedCode,
        correlationId,
      });
    }

    return {
      cartId: cart.id,
      orderChannel: cart.orderChannel,
      ...evaluation,
    };
  }

  async getCartPromotions(
    actor: AuthenticatedActor,
    orderChannel?: 'B2C' | 'B2B',
    cartId?: string,
  ) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const preferred =
      orderChannel === 'B2B'
        ? OrderChannel.B2B
        : orderChannel === 'B2C'
          ? OrderChannel.B2C
          : undefined;
    const cart = await this.loadOwnedActiveCart(actor.customerId, cartId, preferred);
    if (!cart) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.CART_NOT_FOUND,
        'Active cart could not be found',
      );
    }

    if (cart.items.length === 0) {
      return {
        cartId: cart.id,
        orderChannel: cart.orderChannel,
        eligiblePromotions: [],
        appliedPromotions: [],
        rejectedPromotions: [],
        lines: [],
        originalSubtotalPaise: 0,
        itemDiscountPaise: 0,
        orderDiscountPaise: 0,
        totalDiscountPaise: 0,
        discountedSubtotalPaise: 0,
        deliveryFeePaise: 0,
        estimatedPayablePaise: 0,
        totalSavingsPaise: 0,
        appliedCouponCode: cart.appliedCouponCode,
        appliedCouponId: cart.appliedCouponId,
      };
    }

    const { businessContext, lineInputs } = await this.buildEvaluationInputsForCart(cart, now);
    const coupon = cart.appliedCouponCode
      ? await this.repository.findCouponForEvaluation(
          cart.appliedCouponCode,
          actor.customerId,
          businessContext?.businessProfileId ?? null,
        )
      : null;

    const [automaticCampaigns, isFirstOrder] = await Promise.all([
      this.repository.loadActiveAutomaticCampaigns(now, actor.customerId),
      this.repository.isCustomerFirstOrderEligible(actor.customerId, 'NO_CONFIRMED_OR_PAID_ORDERS'),
    ]);

    const evaluation = this.engine.evaluate({
      now,
      orderChannel: cart.orderChannel === OrderChannel.B2B ? 'B2B' : 'B2C',
      customerId: actor.customerId,
      businessContext,
      isFirstOrderEligible: isFirstOrder,
      items: lineInputs,
      automaticCampaigns,
      appliedCoupon: coupon,
      strictCouponValidation: false,
    });

    return {
      cartId: cart.id,
      orderChannel: cart.orderChannel,
      ...evaluation,
    };
  }

  // =========================================================================
  // Shared Evaluation + Reservation for B2B Checkout (Task 18 integration)
  // =========================================================================

  async evaluateForItems(params: {
    now: Date;
    orderChannel: 'B2C' | 'B2B';
    customerId: string;
    businessContext?: {
      businessProfileId: string;
      isApprovedActive: boolean;
      pricingTierId: string | null;
      hasWholesalePricingApplied: boolean;
    };
    items: PromotionEvaluationLineInput[];
    appliedCouponCode?: string | null;
    strictCouponValidation?: boolean;
    deliveryFeePaise?: number;
    tx?: Prisma.TransactionClient;
  }): Promise<PromotionEvaluationResult> {
    const [automaticCampaigns, isFirstOrder, coupon] = await Promise.all([
      this.repository.loadActiveAutomaticCampaigns(params.now, params.customerId, params.tx),
      this.repository.isCustomerFirstOrderEligible(
        params.customerId,
        'NO_CONFIRMED_OR_PAID_ORDERS',
        params.tx,
      ),
      params.appliedCouponCode
        ? this.repository.findCouponForEvaluation(
            params.appliedCouponCode,
            params.customerId,
            params.businessContext?.businessProfileId ?? null,
            params.tx,
          )
        : Promise.resolve(null),
    ]);

    return this.engine.evaluate({
      now: params.now,
      orderChannel: params.orderChannel,
      customerId: params.customerId,
      businessContext: params.businessContext,
      isFirstOrderEligible: isFirstOrder,
      items: params.items,
      automaticCampaigns,
      appliedCoupon: coupon,
      strictCouponValidation: params.strictCouponValidation ?? Boolean(params.appliedCouponCode),
      deliveryFeePaise: params.deliveryFeePaise ?? 0,
    });
  }

  // =========================================================================
  // B2C Shopping Cart & Checkout with Authoritative Promotions
  // =========================================================================

  async getB2cCart(actor: AuthenticatedActor) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    let cart = await this.prisma.cart.findFirst({
      where: {
        customerId: actor.customerId,
        orderChannel: OrderChannel.B2C,
        status: CartStatus.ACTIVE,
      },
      include: {
        items: {
          include: {
            productVariant: {
              include: { product: true },
            },
          },
          orderBy: { addedAt: 'asc' },
        },
      },
    });

    if (!cart) {
      cart = await this.prisma.cart.create({
        data: {
          customerId: actor.customerId,
          orderChannel: OrderChannel.B2C,
          status: CartStatus.ACTIVE,
        },
        include: {
          items: {
            include: { productVariant: { include: { product: true } } },
          },
        },
      });
    }

    const promoSummary = await this.getCartPromotions(actor, 'B2C', cart.id);
    return {
      ...promoSummary,
      evaluatedAt: now.toISOString(),
    };
  }

  async addOrSetB2cCartItem(actor: AuthenticatedActor, dto: AddB2cCartItemDto) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: dto.productVariantId },
      include: { product: true },
    });
    if (
      !variant ||
      !variant.isActive ||
      variant.product.publicationStatus !== PublicationStatus.PUBLISHED ||
      variant.product.productStatus !== ProductStatus.ACTIVE
    ) {
      throw new PromotionException(
        HttpStatus.NOT_FOUND,
        PROMOTION_ERROR_CODES.PROMOTION_PRODUCT_NOT_ELIGIBLE,
        'Product variant is unavailable',
      );
    }

    const stockMap = await this.repository.getSellableStockByVariantIds([variant.id], now);
    const available = stockMap.get(variant.id) ?? 0;
    if (available < dto.quantity) {
      throw new PromotionException(
        HttpStatus.CONFLICT,
        PROMOTION_ERROR_CODES.PROMOTION_STOCK_UNAVAILABLE,
        `Insufficient stock available for SKU ${variant.sku}`,
      );
    }

    await this.repository.runInTransaction(async (tx) => {
      let cart = await tx.cart.findFirst({
        where: {
          customerId: actor.customerId,
          orderChannel: OrderChannel.B2C,
          status: CartStatus.ACTIVE,
        },
      });
      if (!cart) {
        cart = await tx.cart.create({
          data: {
            customerId: actor.customerId,
            orderChannel: OrderChannel.B2C,
            status: CartStatus.ACTIVE,
          },
        });
      }

      await tx.cartItem.upsert({
        where: {
          cartId_productVariantId: { cartId: cart.id, productVariantId: variant.id },
        },
        update: { quantity: dto.quantity, quotedUnitPricePaise: variant.sellingPricePaise },
        create: {
          cartId: cart.id,
          productVariantId: variant.id,
          quantity: dto.quantity,
          quotedUnitPricePaise: variant.sellingPricePaise,
        },
      });
    });

    return this.getB2cCart(actor);
  }

  async removeB2cCartItem(actor: AuthenticatedActor, itemId: string) {
    this.accessPolicy.assertCustomerActor(actor);

    const cart = await this.prisma.cart.findFirst({
      where: {
        customerId: actor.customerId,
        orderChannel: OrderChannel.B2C,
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

    return this.getB2cCart(actor);
  }

  async checkoutB2cCart(actor: AuthenticatedActor, dto: B2cCheckoutDto, correlationId?: string) {
    this.accessPolicy.assertCustomerActor(actor);

    const now = new Date();
    const outcome = await this.repository.runInTransaction(async (tx) => {
      if (dto.idempotencyKey) {
        const existing = await tx.customerOrder.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: { items: true, addressSnapshot: true, fulfilment: true },
        });
        if (existing) {
          if (
            existing.customerId === actor.customerId &&
            existing.orderChannel === OrderChannel.B2C
          ) {
            return { order: existing, created: false };
          }
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.PROMOTION_IDEMPOTENCY_CONFLICT,
            'Idempotency key conflicts with another order',
          );
        }
      }

      const cart = await tx.cart.findFirst({
        where: {
          customerId: actor.customerId,
          orderChannel: OrderChannel.B2C,
          status: CartStatus.ACTIVE,
        },
        include: {
          items: {
            include: { productVariant: { include: { product: true } } },
          },
        },
      });
      if (!cart || cart.items.length === 0) {
        throw new PromotionException(
          HttpStatus.NOT_FOUND,
          PROMOTION_ERROR_CODES.CART_NOT_FOUND,
          'Active B2C cart with items is required for checkout',
        );
      }

      const stockMap = await this.repository.getSellableStockByVariantIds(
        cart.items.map((i) => i.productVariantId),
        now,
        tx,
      );

      const lineInputs: PromotionEvaluationLineInput[] = cart.items.map((ci) => {
        if (
          !ci.productVariant.isActive ||
          ci.productVariant.product.publicationStatus !== PublicationStatus.PUBLISHED ||
          ci.productVariant.product.productStatus !== ProductStatus.ACTIVE
        ) {
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.PROMOTION_PRODUCT_NOT_ELIGIBLE,
            `SKU ${ci.productVariant.sku} is no longer active`,
          );
        }
        const avail = stockMap.get(ci.productVariantId) ?? 0;
        if (avail < ci.quantity) {
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.PROMOTION_STOCK_UNAVAILABLE,
            `Insufficient stock for SKU ${ci.productVariant.sku}`,
          );
        }
        return {
          lineKey: ci.id,
          productId: ci.productVariant.productId,
          productVariantId: ci.productVariantId,
          categoryId: ci.productVariant.product.categoryId,
          sku: ci.productVariant.sku,
          productName: ci.productVariant.product.name,
          variantName: ci.productVariant.variantName,
          quantity: ci.quantity,
          authoritativeUnitPricePaise: ci.productVariant.sellingPricePaise,
          isWholesalePriced: false,
          availableStock: avail,
        };
      });

      const evaluation = await this.evaluateForItems({
        now,
        orderChannel: 'B2C',
        customerId: actor.customerId,
        items: lineInputs,
        appliedCouponCode: cart.appliedCouponCode,
        strictCouponValidation: Boolean(cart.appliedCouponCode),
        deliveryFeePaise: 0,
        tx,
      });

      if (
        dto.expectedPayableTotalPaise !== undefined &&
        dto.expectedPayableTotalPaise !== evaluation.estimatedPayablePaise
      ) {
        throw new PromotionException(
          HttpStatus.CONFLICT,
          PROMOTION_ERROR_CODES.PROMOTION_PRICE_CHANGED,
          'Calculated promotion discount or total changed prior to confirmation; please review updated totals',
        );
      }

      const customer = await tx.customerProfile.findUniqueOrThrow({
        where: { id: actor.customerId },
        include: { user: { select: { mobileNumber: true } } },
      });

      const fulfilmentType =
        dto.fulfilmentType === 'COMPANY_PICKUP'
          ? FulfilmentType.COMPANY_PICKUP
          : FulfilmentType.HOME_DELIVERY;

      let addressCreateData:
        | {
            recipientName: string;
            mobileNumber: string;
            addressLine1: string;
            addressLine2?: string | null;
            landmark?: string | null;
            city: string;
            state: string;
            pinCode: string;
            country: string;
            addressType: OrderAddressType;
          }
        | undefined;
      let pickupWarehouseId: string | undefined;

      if (fulfilmentType === FulfilmentType.COMPANY_PICKUP && dto.pickupWarehouseId) {
        const wh = await tx.warehouse.findUnique({ where: { id: dto.pickupWarehouseId } });
        if (!wh || wh.status !== WarehouseStatus.ACTIVE) {
          throw new PromotionException(
            HttpStatus.CONFLICT,
            PROMOTION_ERROR_CODES.PROMOTION_REQUEST_INVALID,
            'Selected pickup warehouse is inactive',
          );
        }
        pickupWarehouseId = wh.id;
      } else if (dto.addressId) {
        const addr = await tx.customerAddress.findFirst({
          where: { id: dto.addressId, customerId: actor.customerId },
        });
        if (!addr) {
          throw new PromotionException(
            HttpStatus.NOT_FOUND,
            PROMOTION_ERROR_CODES.CART_NOT_FOUND,
            'Delivery address could not be found',
          );
        }
        addressCreateData = {
          recipientName: addr.recipientName,
          mobileNumber: addr.recipientPhone,
          addressLine1: addr.addressLine1,
          addressLine2: addr.addressLine2,
          landmark: addr.landmark,
          city: addr.city,
          state: addr.state,
          pinCode: addr.pinCode,
          country: addr.country,
          addressType: OrderAddressType.HOME_DELIVERY,
        };
      } else {
        const defaultAddr = await tx.customerAddress.findFirst({
          where: { customerId: actor.customerId },
          orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
        });
        if (defaultAddr) {
          addressCreateData = {
            recipientName: defaultAddr.recipientName,
            mobileNumber: defaultAddr.recipientPhone,
            addressLine1: defaultAddr.addressLine1,
            addressLine2: defaultAddr.addressLine2,
            landmark: defaultAddr.landmark,
            city: defaultAddr.city,
            state: defaultAddr.state,
            pinCode: defaultAddr.pinCode,
            country: defaultAddr.country,
            addressType: OrderAddressType.HOME_DELIVERY,
          };
        } else {
          addressCreateData = {
            recipientName: customer.fullName,
            mobileNumber: customer.user.mobileNumber,
            addressLine1: 'Customer Address Pending',
            city: 'Nashik',
            state: 'Maharashtra',
            pinCode: '422001',
            country: 'IN',
            addressType: OrderAddressType.HOME_DELIVERY,
          };
        }
      }

      const orderNumber = `KISAN-ORD-${Date.now().toString().slice(-8)}-${randomBytes(2).toString('hex').toUpperCase()}`;
      const lineMap = new Map(evaluation.lines.map((l) => [l.lineKey, l]));

      const createdOrder = await tx.customerOrder.create({
        data: {
          orderNumber,
          idempotencyKey: dto.idempotencyKey ?? null,
          sourceCartId: cart.id,
          customerId: actor.customerId,
          orderChannel: OrderChannel.B2C,
          orderType: OrderType.DAILY,
          orderStatus: OrderStatus.PENDING_PAYMENT,
          currency: 'INR',
          productSubtotalPaise: evaluation.originalSubtotalPaise,
          discountAmountPaise: evaluation.totalDiscountPaise,
          promotionSavingsPaise: evaluation.totalSavingsPaise,
          appliedCouponCodeSnapshot: evaluation.appliedCouponCode,
          appliedPromotionSnapshot: {
            appliedPromotions: evaluation.appliedPromotions,
            evaluatedAt: now.toISOString(),
          } as unknown as Prisma.InputJsonValue,
          taxAmountPaise: 0,
          packagingFeePaise: 0,
          deliveryFeePaise: evaluation.deliveryFeePaise,
          totalPayablePaise: evaluation.estimatedPayablePaise,
          customerNote: dto.customerNote?.trim() || null,
          items: {
            create: cart.items.map((ci) => {
              const evalLine = lineMap.get(ci.id)!;
              return {
                productVariantId: ci.productVariantId,
                skuSnapshot: ci.productVariant.sku,
                productNameSnapshot: ci.productVariant.product.name,
                variantNameSnapshot: ci.productVariant.variantName,
                packageSizeSnapshot: `${ci.productVariant.packageQuantity} ${ci.productVariant.packageUnit}`,
                unitSellingPricePaise: evalLine.originalUnitPricePaise,
                originalUnitPricePaise: evalLine.originalUnitPricePaise,
                quantity: ci.quantity,
                lineSubtotalPaise: evalLine.lineSubtotalPaise,
                discountAllocationPaise: evalLine.totalDiscountPaise,
                orderLevelDiscountAllocationPaise: evalLine.orderLevelDiscountAllocationPaise,
                finalLineTotalPaise: evalLine.finalLineTotalPaise,
                appliedPromotionId: evalLine.appliedPromotionId,
                appliedCampaignId: evalLine.appliedCampaignId,
                appliedCouponId: evalLine.appliedCouponId,
                discountTypeSnapshot: evalLine.discountTypeSnapshot,
                promotionDescriptionSnapshot: evalLine.promotionDescriptionSnapshot,
                isPromotionalFreeItem: evalLine.isPromotionalFreeItem,
                productSnapshot: {
                  productId: ci.productVariant.productId,
                  categoryId: ci.productVariant.product.categoryId,
                  weightGrams: ci.productVariant.weightGrams,
                  packageQuantity: ci.productVariant.packageQuantity,
                  packageUnit: ci.productVariant.packageUnit,
                },
              };
            }),
          },
          ...(addressCreateData ? { addressSnapshot: { create: addressCreateData } } : {}),
          statusHistory: {
            create: {
              previousStatus: null,
              newStatus: OrderStatus.PENDING_PAYMENT,
              statusReason: 'B2C order created with authoritative promotion snapshot',
              actorType: OrderStatusActorType.CUSTOMER,
              actorUserId: actor.userId,
              metadata: {
                promotionSavingsPaise: evaluation.totalSavingsPaise,
                appliedCouponCode: evaluation.appliedCouponCode,
              },
            },
          },
          fulfilment: {
            create: {
              fulfilmentType,
              fulfilmentStatus: OrderFulfilmentStatus.PENDING,
              ...(pickupWarehouseId ? { pickupWarehouseId } : {}),
            },
          },
        },
        include: { items: true, addressSnapshot: true, fulfilment: true },
      });

      // FEFO stock reservation for all items (including BOGO free items!)
      await this.reserveFefoStockForB2cOrder(createdOrder.id, cart.items, now, tx);

      // Transactionally reserve coupon/promotion usages
      if (evaluation.appliedPromotions.length > 0) {
        await this.usageService.reserveUsagesForOrder(
          {
            orderId: createdOrder.id,
            cartId: cart.id,
            customerId: actor.customerId,
            businessProfileId: null,
            appliedPromotions: evaluation.appliedPromotions,
            actorUserId: actor.userId,
            idempotencyKey: dto.idempotencyKey ?? createdOrder.id,
            correlationId,
          },
          tx,
        );
      }

      await tx.cart.update({
        where: { id: cart.id },
        data: { status: CartStatus.CONVERTED },
      });

      return { order: createdOrder, evaluation, created: true };
    });

    if (outcome.created && outcome.evaluation && outcome.evaluation.totalSavingsPaise > 0) {
      await this.notificationService.notifyTransactionalPromotionEvent({
        trigger: 'PROMOTION_APPLIED_AT_CHECKOUT',
        dedupKey: `promo_checkout_${outcome.order.id}`,
        customerId: actor.customerId,
        orderId: outcome.order.id,
        orderNumber: outcome.order.orderNumber,
        savingsRupees: (outcome.evaluation.totalSavingsPaise / 100).toFixed(2),
        correlationId,
      });
    }

    return {
      orderId: outcome.order.id,
      orderNumber: outcome.order.orderNumber,
      orderChannel: outcome.order.orderChannel,
      orderStatus: outcome.order.orderStatus,
      productSubtotalPaise: outcome.order.productSubtotalPaise,
      discountAmountPaise: outcome.order.discountAmountPaise,
      promotionSavingsPaise: outcome.order.promotionSavingsPaise,
      appliedCouponCodeSnapshot: outcome.order.appliedCouponCodeSnapshot,
      appliedPromotionSnapshot: outcome.order.appliedPromotionSnapshot,
      totalPayablePaise: outcome.order.totalPayablePaise,
      items: outcome.order.items,
      created: outcome.created,
    };
  }

  private async loadOwnedActiveCart(
    customerId: string,
    cartId?: string,
    preferredChannel?: OrderChannel,
  ) {
    if (cartId) {
      const cart = await this.prisma.cart.findFirst({
        where: {
          id: cartId,
          status: CartStatus.ACTIVE,
          OR: [
            { customerId },
            {
              businessProfile: {
                memberships: {
                  some: {
                    user: { customerProfile: { id: customerId } },
                    membershipStatus: 'ACTIVE',
                  },
                },
              },
            },
          ],
        },
        include: {
          businessProfile: true,
          items: {
            include: { productVariant: { include: { product: true } } },
            orderBy: { addedAt: 'asc' },
          },
        },
      });
      return cart;
    }

    return this.prisma.cart.findFirst({
      where: {
        customerId,
        status: CartStatus.ACTIVE,
        ...(preferredChannel ? { orderChannel: preferredChannel } : {}),
      },
      include: {
        businessProfile: true,
        items: {
          include: { productVariant: { include: { product: true } } },
          orderBy: { addedAt: 'asc' },
        },
      },
      orderBy: [{ updatedAt: 'desc' }],
    });
  }

  private async buildEvaluationInputsForCart(
    cart: NonNullable<Awaited<ReturnType<PromotionService['loadOwnedActiveCart']>>>,
    now: Date,
  ): Promise<{
    businessContext?: {
      businessProfileId: string;
      isApprovedActive: boolean;
      pricingTierId: string | null;
      hasWholesalePricingApplied: boolean;
    };
    lineInputs: PromotionEvaluationLineInput[];
  }> {
    const stockMap = await this.repository.getSellableStockByVariantIds(
      cart.items.map((i) => i.productVariantId),
      now,
    );

    if (cart.orderChannel === OrderChannel.B2B && cart.businessProfile) {
      const business = cart.businessProfile;
      const assignment = await this.prisma.businessPricingAssignment.findFirst({
        where: {
          businessProfileId: business.id,
          isActive: true,
          approvalStatus: ApprovalStatus.APPROVED,
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        },
        include: { pricingTier: true },
        orderBy: { createdAt: 'desc' },
      });

      const variantIds = cart.items.map((i) => i.productVariantId);
      const variants = await this.prisma.productVariant.findMany({
        where: { id: { in: variantIds } },
        include: {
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
      const vMap = new Map(variants.map((v) => [v.id, v]));
      const tierEffective = Boolean(
        assignment &&
        assignment.pricingTier.isActive &&
        this.businessPricing.isEffectiveAt(
          assignment.pricingTier.effectiveFrom,
          assignment.pricingTier.effectiveTo,
          now,
        ),
      );

      let anyWholesale = false;
      const lineInputs: PromotionEvaluationLineInput[] = cart.items.map((ci) => {
        const v = vMap.get(ci.productVariantId);
        let unitPrice = ci.productVariant.sellingPricePaise;
        let isWholesale = false;

        if (v && tierEffective) {
          const rules = v.businessPriceTiers ?? [];
          const matched = rules.find(
            (r) =>
              this.businessPricing.isEffectiveAt(r.effectiveFrom, r.effectiveTo, now) &&
              ci.quantity >= r.minQuantity &&
              (r.maxQuantity === null || ci.quantity <= r.maxQuantity),
          );
          if (matched) {
            unitPrice = matched.unitPricePaise;
            isWholesale = true;
            anyWholesale = true;
          }
        }

        return {
          lineKey: ci.id,
          productId: ci.productVariant.productId,
          productVariantId: ci.productVariantId,
          categoryId: ci.productVariant.product.categoryId,
          sku: ci.productVariant.sku,
          productName: ci.productVariant.product.name,
          variantName: ci.productVariant.variantName,
          quantity: ci.quantity,
          authoritativeUnitPricePaise: unitPrice,
          isWholesalePriced: isWholesale,
          availableStock: stockMap.get(ci.productVariantId) ?? 0,
        };
      });

      return {
        businessContext: {
          businessProfileId: business.id,
          isApprovedActive:
            business.verificationStatus === 'APPROVED' && business.accountStatus === 'ACTIVE',
          pricingTierId: assignment?.pricingTierId ?? null,
          hasWholesalePricingApplied: anyWholesale,
        },
        lineInputs,
      };
    }

    return {
      lineInputs: cart.items.map((ci) => ({
        lineKey: ci.id,
        productId: ci.productVariant.productId,
        productVariantId: ci.productVariantId,
        categoryId: ci.productVariant.product.categoryId,
        sku: ci.productVariant.sku,
        productName: ci.productVariant.product.name,
        variantName: ci.productVariant.variantName,
        quantity: ci.quantity,
        authoritativeUnitPricePaise: ci.productVariant.sellingPricePaise,
        isWholesalePriced: false,
        availableStock: stockMap.get(ci.productVariantId) ?? 0,
      })),
    };
  }

  private async reserveFefoStockForB2cOrder(
    orderId: string,
    items: Array<{ productVariantId: string; quantity: number }>,
    now: Date,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const todayDateOnly = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const reservationExpiry = new Date(now.getTime() + 30 * 60 * 1000);

    for (const item of items) {
      let remaining = item.quantity;
      const eligibleBalances = await tx.$queryRaw<
        Array<{
          balance_id: string;
          warehouse_id: string;
          inventory_batch_id: string;
          on_hand_quantity: number;
          reserved_quantity: number;
        }>
      >`
        SELECT ibal.id AS balance_id,
               ibal.warehouse_id,
               ibal.inventory_batch_id,
               ibal.on_hand_quantity,
               ibal.reserved_quantity
        FROM inventory_balances ibal
        INNER JOIN inventory_batches ibat ON ibat.id = ibal.inventory_batch_id
        INNER JOIN warehouses wh ON wh.id = ibal.warehouse_id
        WHERE ibal.product_variant_id = ${item.productVariantId}::uuid
          AND wh.status = 'ACTIVE'
          AND ibat.batch_status = 'RELEASED'
          AND ibat.inspection_status IN ('PASSED', 'PARTIALLY_PASSED')
          AND (ibat.expiry_date IS NULL OR ibat.expiry_date >= ${todayDateOnly}::date)
          AND (ibal.on_hand_quantity - ibal.reserved_quantity) > 0
        ORDER BY ibat.expiry_date ASC NULLS LAST, ibat.received_date ASC
        FOR UPDATE OF ibal
      `;

      for (const bal of eligibleBalances) {
        if (remaining <= 0) break;
        const avail = bal.on_hand_quantity - bal.reserved_quantity;
        if (avail <= 0) continue;
        const take = Math.min(remaining, avail);
        const updated = await tx.$executeRaw`
          UPDATE inventory_balances
          SET reserved_quantity = reserved_quantity + ${take},
              updated_at = NOW()
          WHERE id = ${bal.balance_id}::uuid
            AND (on_hand_quantity - reserved_quantity) >= ${take}
        `;
        if (updated !== 1) continue;

        await tx.inventoryReservation.create({
          data: {
            productVariantId: item.productVariantId,
            inventoryBatchId: bal.inventory_batch_id,
            warehouseId: bal.warehouse_id,
            referenceType: 'B2C_ORDER',
            referenceId: orderId,
            customerOrderId: orderId,
            reservedQuantity: take,
            reservationStatus: ReservationStatus.ACTIVE,
            reservedAt: now,
            expiresAt: reservationExpiry,
          },
        });
        remaining -= take;
      }

      if (remaining > 0) {
        throw new PromotionException(
          HttpStatus.CONFLICT,
          PROMOTION_ERROR_CODES.PROMOTION_STOCK_UNAVAILABLE,
          'Insufficient sellable stock during checkout reservation',
        );
      }
    }
  }
}
