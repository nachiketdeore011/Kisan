import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  CartStatus,
  FulfilmentType,
  GuestOtpVerificationStatus,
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
import { normalizeIndianMobile } from '../auth/auth-crypto.util';
import { InventoryStockService } from '../inventory/inventory-stock.service';
import { DomainNotificationEventsService } from '../notifications/domain-notification-events.service';
import { PaymentService } from '../payments/payment.service';
import { PromotionEngineService } from '../promotions/promotion-engine.service';
import { PromotionRepository } from '../promotions/promotion.repository';
import { PromotionUsageService } from '../promotions/promotion-usage.service';
import { ORDER_ERROR_CODES } from './order-errors';
import type { CheckoutValidateDto, CreateCheckoutOrderDto } from './dto/orders.dto';

export interface CheckoutIdentity {
  actor?: AuthenticatedActor;
  guestCartToken?: string;
}

@Injectable()
export class OrderCheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryStock: InventoryStockService,
    private readonly promotionRepository: PromotionRepository,
    private readonly promotionEngine: PromotionEngineService,
    private readonly promotionUsageService: PromotionUsageService,
    @Optional() private readonly paymentService?: PaymentService,
    @Optional() private readonly domainEvents?: DomainNotificationEventsService,
  ) {}

  private hashGuestToken(raw: string): string {
    return createHash('sha256').update(raw.trim()).digest('hex');
  }

  private generateOrderNumber(): string {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    return `KIS-${date}-${suffix}`;
  }

  private async loadOrderConfig() {
    const cfg = await this.prisma.orderConfiguration.findUnique({
      where: { configKey: 'DEFAULT' },
    });
    return {
      businessTimezone: cfg?.businessTimezone ?? 'Asia/Kolkata',
      dailyCancellationWindowHours: cfg?.dailyCancellationWindowHours ?? 6,
      allowCustomerCancellationBeforeDispatch: cfg?.allowCustomerCancellationBeforeDispatch ?? true,
      inventoryReservationExpiryMinutes: cfg?.inventoryReservationExpiryMinutes ?? 15,
      guestCheckoutEnabled: cfg?.guestCheckoutEnabled ?? true,
    };
  }

  private async resolveActiveB2cCart(identity: CheckoutIdentity) {
    if (identity.actor?.kind === 'CUSTOMER') {
      return this.prisma.cart.findFirst({
        where: {
          customerId: identity.actor.customerId,
          orderChannel: OrderChannel.B2C,
          status: CartStatus.ACTIVE,
        },
        include: {
          items: {
            include: {
              productVariant: {
                include: { product: { include: { category: true } } },
              },
            },
          },
        },
        orderBy: { updatedAt: 'desc' },
      });
    }

    if (identity.guestCartToken?.trim()) {
      return this.prisma.cart.findFirst({
        where: {
          guestTokenHash: this.hashGuestToken(identity.guestCartToken),
          orderChannel: OrderChannel.B2C,
          status: CartStatus.ACTIVE,
        },
        include: {
          items: {
            include: {
              productVariant: {
                include: { product: { include: { category: true } } },
              },
            },
          },
        },
      });
    }

    return null;
  }

  async validateCheckout(identity: CheckoutIdentity, dto: CheckoutValidateDto) {
    const cfg = await this.loadOrderConfig();
    if (!identity.actor && !cfg.guestCheckoutEnabled) {
      throw new AppException(
        'Guest checkout is currently disabled',
        HttpStatus.FORBIDDEN,
        ORDER_ERROR_CODES.ORDER_GUEST_CHECKOUT_DISABLED,
      );
    }

    const cart = await this.resolveActiveB2cCart(identity);
    if (!cart || cart.items.length === 0) {
      throw new AppException(
        'Your cart is empty',
        HttpStatus.BAD_REQUEST,
        ORDER_ERROR_CODES.ORDER_EMPTY_CART,
      );
    }

    const variantIds = cart.items.map((i) => i.productVariantId);
    const stockMap = await this.inventoryStock.getAvailableQuantityByVariants(variantIds);

    for (const item of cart.items) {
      const v = item.productVariant;
      if (
        !v.isActive ||
        v.approvalStatus !== ApprovalStatus.APPROVED ||
        v.product.productStatus !== ProductStatus.ACTIVE ||
        v.product.publicationStatus !== PublicationStatus.PUBLISHED
      ) {
        throw new AppException(
          `${v.product.name} (${v.variantName}) is currently unavailable`,
          HttpStatus.CONFLICT,
          ORDER_ERROR_CODES.ORDER_VARIANT_UNAVAILABLE,
        );
      }
      const avail = stockMap.get(v.id) ?? 0;
      if (avail < item.quantity) {
        throw new AppException(
          `Insufficient stock for ${v.product.name} (${v.variantName}). Available: ${avail}`,
          HttpStatus.CONFLICT,
          ORDER_ERROR_CODES.ORDER_INSUFFICIENT_STOCK,
        );
      }
    }

    let addressSnapshot: {
      recipientName: string;
      mobileNumber: string;
      addressLine1: string;
      addressLine2: string | null;
      landmark: string | null;
      city: string;
      state: string;
      pinCode: string;
    } | null = null;
    let pickupWarehouse: { id: string; name: string; address: string; city: string; state: string; pinCode: string } | null = null;

    if (dto.fulfilmentType === FulfilmentType.HOME_DELIVERY) {
      if (dto.shippingAddressId && identity.actor?.kind === 'CUSTOMER') {
        const addr = await this.prisma.customerAddress.findFirst({
          where: { id: dto.shippingAddressId, customerId: identity.actor.customerId },
        });
        if (!addr) {
          throw new AppException(
            'Shipping address not found',
            HttpStatus.NOT_FOUND,
            ORDER_ERROR_CODES.ORDER_ADDRESS_NOT_FOUND,
          );
        }
        addressSnapshot = {
          recipientName: addr.recipientName,
          mobileNumber: addr.recipientPhone,
          addressLine1: addr.addressLine1,
          addressLine2: addr.addressLine2,
          landmark: addr.landmark,
          city: addr.city,
          state: addr.state,
          pinCode: addr.pinCode,
        };
      } else if (dto.shippingAddress) {
        const phone = normalizeIndianMobile(dto.shippingAddress.mobileNumber);
        addressSnapshot = {
          recipientName: dto.shippingAddress.recipientName.trim(),
          mobileNumber: phone ?? dto.shippingAddress.mobileNumber.trim(),
          addressLine1: dto.shippingAddress.addressLine1.trim(),
          addressLine2: dto.shippingAddress.addressLine2?.trim() || null,
          landmark: dto.shippingAddress.landmark?.trim() || null,
          city: dto.shippingAddress.city.trim(),
          state: dto.shippingAddress.state.trim(),
          pinCode: dto.shippingAddress.pinCode.trim(),
        };
      } else {
        throw new AppException(
          'Shipping address is required for home delivery',
          HttpStatus.BAD_REQUEST,
          ORDER_ERROR_CODES.ORDER_ADDRESS_REQUIRED,
        );
      }

      const rule = await this.prisma.serviceabilityRule.findFirst({
        where: { postalCode: addressSnapshot.pinCode, isActive: true },
      });
      if (rule && rule.serviceabilityStatus !== 'SERVICEABLE') {
        throw new AppException(
          `Delivery is currently not serviceable for PIN code ${addressSnapshot.pinCode}`,
          HttpStatus.CONFLICT,
          ORDER_ERROR_CODES.ORDER_ADDRESS_NOT_SERVICEABLE,
        );
      }
    } else {
      const wh = dto.pickupWarehouseId
        ? await this.prisma.warehouse.findFirst({
            where: { id: dto.pickupWarehouseId, status: WarehouseStatus.ACTIVE },
          })
        : await this.prisma.warehouse.findFirst({
            where: { status: WarehouseStatus.ACTIVE },
            orderBy: { createdAt: 'asc' },
          });
      if (!wh) {
        throw new AppException(
          'Selected pickup warehouse could not be found',
          HttpStatus.NOT_FOUND,
          ORDER_ERROR_CODES.ORDER_PICKUP_WAREHOUSE_NOT_FOUND,
        );
      }
      pickupWarehouse = {
        id: wh.id,
        name: wh.name,
        address: wh.address,
        city: wh.city,
        state: wh.state,
        pinCode: wh.pinCode,
      };
    }

    const now = new Date();
    const customerId = identity.actor?.kind === 'CUSTOMER' ? identity.actor.customerId : null;
    const promoCustomerKey = customerId ?? '00000000-0000-0000-0000-000000000000';
    const lineInputs = cart.items.map((item) => ({
      lineKey: item.id,
      productId: item.productVariant.productId,
      productVariantId: item.productVariantId,
      categoryId: item.productVariant.product.categoryId,
      sku: item.productVariant.sku,
      productName: item.productVariant.product.name,
      variantName: item.productVariant.variantName,
      quantity: item.quantity,
      authoritativeUnitPricePaise: item.productVariant.sellingPricePaise,
      isWholesalePriced: false,
      availableStock: stockMap.get(item.productVariantId) ?? 0,
    }));

    const automaticCampaigns = await this.promotionRepository.loadActiveAutomaticCampaigns(
      now,
      promoCustomerKey,
    );
    const appliedCoupon =
      customerId && cart.appliedCouponCode
        ? await this.promotionRepository.findCouponForEvaluation(
            cart.appliedCouponCode,
            customerId,
            null,
          )
        : null;
    const isFirstOrderEligible = customerId
      ? await this.promotionRepository.isCustomerFirstOrderEligible(
          customerId,
          'NO_CONFIRMED_OR_PAID_ORDERS',
        )
      : false;

    const evaluation = this.promotionEngine.evaluate({
      now,
      orderChannel: 'B2C',
      customerId: promoCustomerKey,
      isFirstOrderEligible,
      items: lineInputs,
      automaticCampaigns,
      appliedCoupon,
      strictCouponValidation: false,
    });

    const deliveryFeePaise = 0; // Configurable via DeliveryPricingRule when configured in Task 17
    const totalPayablePaise = Math.max(0, evaluation.discountedSubtotalPaise + deliveryFeePaise);

    return {
      valid: true,
      cartId: cart.id,
      orderType: dto.orderType ?? OrderType.DAILY,
      fulfilmentType: dto.fulfilmentType,
      productSubtotalPaise: evaluation.originalSubtotalPaise,
      discountAmountPaise: evaluation.totalDiscountPaise,
      deliveryFeePaise,
      totalPayablePaise,
      appliedCouponCode: evaluation.appliedCouponCode ?? null,
      appliedPromotions: evaluation.appliedPromotions,
      addressSnapshot,
      pickupWarehouse,
      itemCount: cart.items.reduce((sum, i) => sum + i.quantity, 0),
    };
  }

  async createOrderFromCart(
    identity: CheckoutIdentity,
    dto: CreateCheckoutOrderDto,
    correlationId?: string,
  ) {
    const existingByIdem = await this.prisma.customerOrder.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: { items: true, addressSnapshot: true, fulfilment: true },
    });
    if (existingByIdem) {
      if (
        identity.actor?.kind === 'CUSTOMER' &&
        existingByIdem.customerId !== identity.actor.customerId
      ) {
        throw new AppException(
          'Idempotency key is already used by another order',
          HttpStatus.CONFLICT,
          ORDER_ERROR_CODES.ORDER_IDEMPOTENCY_CONFLICT,
        );
      }
      return { order: existingByIdem, payment: null, idempotentReplay: true };
    }

    const validation = await this.validateCheckout(identity, dto);
    const isGuest = !identity.actor || identity.actor.kind !== 'CUSTOMER';
    if (isGuest && (!dto.guestMobileNumber || !dto.guestName)) {
      throw new AppException(
        'Guest name and mobile number are required for guest checkout',
        HttpStatus.BAD_REQUEST,
        ORDER_ERROR_CODES.ORDER_GUEST_INFO_REQUIRED,
      );
    }

    const cfg = await this.loadOrderConfig();
    const reservationExpiresAt = new Date(
      Date.now() + cfg.inventoryReservationExpiryMinutes * 60 * 1000,
    );

    const createdOrder = await this.prisma.$transaction(async (tx) => {
      const cart = await tx.cart.findUniqueOrThrow({
        where: { id: validation.cartId },
        include: {
          items: {
            include: { productVariant: { include: { product: { include: { category: true } } } } },
          },
        },
      });

      const now = new Date();
      const customerId = identity.actor?.kind === 'CUSTOMER' ? identity.actor.customerId : null;
      const promoCustomerKey = customerId ?? '00000000-0000-0000-0000-000000000000';
      const stockMap = await this.inventoryStock.getAvailableQuantityByVariants(
        cart.items.map((i) => i.productVariantId),
        tx,
      );
      const lineInputs = cart.items.map((item) => ({
        lineKey: item.id,
        productId: item.productVariant.productId,
        productVariantId: item.productVariantId,
        categoryId: item.productVariant.product.categoryId,
        sku: item.productVariant.sku,
        productName: item.productVariant.product.name,
        variantName: item.productVariant.variantName,
        quantity: item.quantity,
        authoritativeUnitPricePaise: item.productVariant.sellingPricePaise,
        isWholesalePriced: false,
        availableStock: stockMap.get(item.productVariantId) ?? 0,
      }));

      const automaticCampaigns = await this.promotionRepository.loadActiveAutomaticCampaigns(
        now,
        promoCustomerKey,
        tx,
      );
      const appliedCoupon =
        customerId && cart.appliedCouponCode
          ? await this.promotionRepository.findCouponForEvaluation(
              cart.appliedCouponCode,
              customerId,
              null,
              tx,
            )
          : null;
      const isFirstOrderEligible = customerId
        ? await this.promotionRepository.isCustomerFirstOrderEligible(
            customerId,
            'NO_CONFIRMED_OR_PAID_ORDERS',
            tx,
          )
        : false;

      const evaluation = this.promotionEngine.evaluate({
        now,
        orderChannel: 'B2C',
        customerId: promoCustomerKey,
        isFirstOrderEligible,
        items: lineInputs,
        automaticCampaigns,
        appliedCoupon,
        strictCouponValidation: Boolean(appliedCoupon),
      });

      const totalPayablePaise = Math.max(0, evaluation.discountedSubtotalPaise + validation.deliveryFeePaise);
      const orderNumber = this.generateOrderNumber();

      const order = await tx.customerOrder.create({
        data: {
          orderNumber,
          idempotencyKey: dto.idempotencyKey,
          sourceCartId: cart.id,
          customerId,
          orderChannel: OrderChannel.B2C,
          appliedCouponCodeSnapshot: evaluation.appliedCouponCode ?? null,
          appliedPromotionSnapshot:
            evaluation.appliedPromotions.length > 0
              ? (evaluation.appliedPromotions as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
          promotionSavingsPaise: evaluation.totalDiscountPaise,
          guestName: isGuest ? dto.guestName?.trim() : null,
          guestMobileNumber: isGuest
            ? (normalizeIndianMobile(dto.guestMobileNumber!) ?? dto.guestMobileNumber!.trim())
            : null,
          guestEmail: isGuest ? dto.guestEmail?.trim().toLowerCase() || null : null,
          guestOtpVerificationStatus: isGuest
            ? GuestOtpVerificationStatus.PENDING
            : GuestOtpVerificationStatus.NOT_REQUIRED,
          orderType: dto.orderType ?? OrderType.DAILY,
          orderStatus: OrderStatus.PENDING_PAYMENT,
          businessTimezone: cfg.businessTimezone,
          targetSundayDate: dto.targetSundayDate ? new Date(dto.targetSundayDate) : null,
          preorderCreatedAt: dto.orderType === OrderType.SUNDAY_PREORDER ? now : null,
          currency: 'INR',
          productSubtotalPaise: evaluation.originalSubtotalPaise,
          discountAmountPaise: evaluation.totalDiscountPaise,
          taxAmountPaise: 0,
          packagingFeePaise: 0,
          deliveryFeePaise: validation.deliveryFeePaise,
          totalPayablePaise,
          customerNote: dto.customerNote?.trim() || null,
          items: {
            create: cart.items.map((item) => {
              const v = item.productVariant;
              const linePromo = evaluation.lines.find((lr) => lr.lineKey === item.id);
              const lineSubtotal = v.sellingPricePaise * item.quantity;
              const discountAlloc = linePromo?.totalDiscountPaise ?? 0;
              return {
                productVariantId: v.id,
                skuSnapshot: v.sku,
                productNameSnapshot: v.product.name,
                variantNameSnapshot: v.variantName,
                packageSizeSnapshot: `${v.packageQuantity}${v.packageUnit}`,
                unitSellingPricePaise: v.sellingPricePaise,
                quantity: item.quantity,
                lineSubtotalPaise: lineSubtotal,
                discountAllocationPaise: discountAlloc,
                taxAmountPaise: 0,
                finalLineTotalPaise: Math.max(0, lineSubtotal - discountAlloc),
                pricingSource: 'RETAIL',
                originalUnitPricePaise: v.sellingPricePaise,
                appliedPromotionId: linePromo?.appliedPromotionId ?? null,
                appliedCampaignId: linePromo?.appliedCampaignId ?? null,
                appliedCouponId: linePromo?.appliedCouponId ?? null,
                discountTypeSnapshot: linePromo?.discountTypeSnapshot ?? null,
                promotionDescriptionSnapshot: linePromo?.promotionDescriptionSnapshot ?? null,
                orderLevelDiscountAllocationPaise: linePromo?.orderLevelDiscountAllocationPaise ?? 0,
                isPromotionalFreeItem: linePromo?.isPromotionalFreeItem ?? false,
                productSnapshot: {
                  productId: v.productId,
                  productName: v.product.name,
                  productSlug: v.product.slug,
                  categoryId: v.product.categoryId,
                  categoryName: v.product.category.name,
                  sku: v.sku,
                },
              };
            }),
          },
          ...(validation.addressSnapshot
            ? {
                addressSnapshot: {
                  create: {
                    recipientName: validation.addressSnapshot.recipientName,
                    mobileNumber: validation.addressSnapshot.mobileNumber,
                    addressLine1: validation.addressSnapshot.addressLine1,
                    addressLine2: validation.addressSnapshot.addressLine2,
                    landmark: validation.addressSnapshot.landmark,
                    city: validation.addressSnapshot.city,
                    state: validation.addressSnapshot.state,
                    pinCode: validation.addressSnapshot.pinCode,
                    addressType: OrderAddressType.HOME_DELIVERY,
                  },
                },
              }
            : {}),
          fulfilment: {
            create: {
              fulfilmentType: dto.fulfilmentType,
              fulfilmentStatus: OrderFulfilmentStatus.PENDING,
              deliverySlotRef: dto.deliverySlotRef ?? null,
              pickupWarehouseId: validation.pickupWarehouse?.id ?? null,
              pickupLocationSnapshot: validation.pickupWarehouse
                ? (validation.pickupWarehouse as unknown as Prisma.InputJsonValue)
                : Prisma.JsonNull,
            },
          },
          statusHistory: {
            create: {
              previousStatus: null,
              newStatus: OrderStatus.PENDING_PAYMENT,
              statusReason: 'Order created from checkout',
              actorType: isGuest ? OrderStatusActorType.GUEST : OrderStatusActorType.CUSTOMER,
              actorUserId: identity.actor?.kind === 'CUSTOMER' ? identity.actor.userId : null,
              isCustomerVisible: true,
            },
          },
        },
        include: { items: true, addressSnapshot: true, fulfilment: true },
      });

      // Atomic FEFO stock reservation inside DB transaction (prevents overselling)
      await this.inventoryStock.allocateAndReserveFefoTx(tx, {
        items: cart.items.map((i) => ({
          productVariantId: i.productVariantId,
          quantity: i.quantity,
        })),
        referenceType: 'CUSTOMER_ORDER',
        referenceId: order.id,
        customerOrderId: order.id,
        expiresAt: reservationExpiresAt,
      });

      // Reserve applied promotion/coupon usages atomically
      if (customerId && evaluation.appliedPromotions.length > 0) {
        await this.promotionUsageService.reserveUsagesForOrder(
          {
            orderId: order.id,
            cartId: cart.id,
            customerId,
            businessProfileId: null,
            appliedPromotions: evaluation.appliedPromotions,
            actorUserId: identity.actor?.kind === 'CUSTOMER' ? identity.actor.userId : null,
            idempotencyKey: dto.idempotencyKey,
            correlationId: correlationId ?? null,
            reservationWindowMinutes: cfg.inventoryReservationExpiryMinutes,
          },
          tx,
        );
      }

      // Mark cart converted
      await tx.cart.update({
        where: { id: cart.id },
        data: { status: CartStatus.CONVERTED },
      });

      return order;
    });

    // External payment initiation MUST happen outside the DB transaction!
    let payment: unknown = null;
    if (
      dto.initiatePayment !== false &&
      identity.actor?.kind === 'CUSTOMER' &&
      this.paymentService &&
      createdOrder.totalPayablePaise > 0
    ) {
      const paymentInit = await this.paymentService.initiatePayment(
        identity.actor,
        `order-pay:${createdOrder.id}`,
        { orderId: createdOrder.id },
        correlationId,
      );
      payment = paymentInit.payment;
    }

    if (this.domainEvents && createdOrder.customerId) {
      void this.domainEvents.emitOrderStatusEvent({
        orderId: createdOrder.id,
        orderNumber: createdOrder.orderNumber,
        customerId: createdOrder.customerId,
        status: createdOrder.orderStatus,
        correlationId,
      });
    }

    return {
      order: createdOrder,
      payment,
      idempotentReplay: false,
    };
  }
}
