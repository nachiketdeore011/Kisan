import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  CartStatus,
  OrderChannel,
  ProductStatus,
  PublicationStatus,
} from '../../generated/prisma/client';
import { InventoryStockService } from '../inventory/inventory-stock.service';
import { PromotionService } from '../promotions/promotion.service';
import { CART_ERROR_CODES } from './cart-errors';
import type {
  AddWishlistItemDto,
  MergeGuestCartDto,
  MoveWishlistToCartDto,
  UpdateCartItemQuantityDto,
  UpsertCartItemDto,
} from './dto/cart.dto';

export interface CartIdentity {
  customerId?: string;
  guestCartToken?: string;
}

@Injectable()
export class CartService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryStock: InventoryStockService,
    private readonly promotionService: PromotionService,
  ) {}

  private hashGuestToken(raw: string): string {
    return createHash('sha256').update(raw.trim()).digest('hex');
  }

  private async resolveOrCreateCart(identity: CartIdentity, createIfMissing: boolean) {
    if (identity.customerId) {
      let cart = await this.prisma.cart.findFirst({
        where: {
          customerId: identity.customerId,
          orderChannel: OrderChannel.B2C,
          status: CartStatus.ACTIVE,
        },
        include: { items: true },
        orderBy: { updatedAt: 'desc' },
      });
      if (!cart && createIfMissing) {
        cart = await this.prisma.cart.create({
          data: {
            customerId: identity.customerId,
            orderChannel: OrderChannel.B2C,
            status: CartStatus.ACTIVE,
          },
          include: { items: true },
        });
      }
      return { cart, issuedGuestToken: undefined };
    }

    const rawToken = identity.guestCartToken?.trim();
    if (rawToken) {
      const tokenHash = this.hashGuestToken(rawToken);
      let cart = await this.prisma.cart.findFirst({
        where: { guestTokenHash: tokenHash, status: CartStatus.ACTIVE },
        include: { items: true },
      });
      if (!cart && createIfMissing) {
        const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        cart = await this.prisma.cart.create({
          data: {
            guestTokenHash: tokenHash,
            orderChannel: OrderChannel.B2C,
            status: CartStatus.ACTIVE,
            expiresAt,
          },
          include: { items: true },
        });
      }
      return { cart, issuedGuestToken: undefined };
    }

    if (!createIfMissing) {
      return { cart: null, issuedGuestToken: undefined };
    }

    const issuedGuestToken = randomBytes(24).toString('base64url');
    const tokenHash = this.hashGuestToken(issuedGuestToken);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const cart = await this.prisma.cart.create({
      data: {
        guestTokenHash: tokenHash,
        orderChannel: OrderChannel.B2C,
        status: CartStatus.ACTIVE,
        expiresAt,
      },
      include: { items: true },
    });
    return { cart, issuedGuestToken };
  }

  async getCart(identity: CartIdentity, actor?: AuthenticatedActor) {
    if (actor?.kind === 'CUSTOMER') {
      return this.promotionService.getB2cCart(actor);
    }

    const { cart } = await this.resolveOrCreateCart(identity, false);
    if (!cart) {
      return {
        cartId: null,
        orderChannel: OrderChannel.B2C,
        items: [],
        subtotalPaise: 0,
        originalSubtotalPaise: 0,
        totalDiscountPaise: 0,
        discountedSubtotalPaise: 0,
        estimatedPayablePaise: 0,
        appliedCouponCode: null,
        appliedPromotions: [],
        warnings: [],
      };
    }

    return this.buildGuestCartView(cart.id);
  }

  private async buildGuestCartView(cartId: string) {
    const cart = await this.prisma.cart.findUnique({
      where: { id: cartId },
      include: {
        items: {
          include: {
            productVariant: {
              include: {
                product: { select: { id: true, name: true, slug: true, productStatus: true, publicationStatus: true } },
              },
            },
          },
          orderBy: { addedAt: 'asc' },
        },
      },
    });
    if (!cart) {
      throw new AppException(
        'Cart not found',
        HttpStatus.NOT_FOUND,
        CART_ERROR_CODES.CART_NOT_FOUND,
      );
    }

    const variantIds = cart.items.map((i) => i.productVariantId);
    const stockMap = await this.inventoryStock.getAvailableQuantityByVariants(variantIds);
    const warnings: Array<{ itemId: string; code: string; message: string }> = [];

    let subtotalPaise = 0;
    const items = cart.items.map((item) => {
      const v = item.productVariant;
      const availableQuantity = stockMap.get(v.id) ?? 0;
      const isSellable =
        v.isActive &&
        v.approvalStatus === ApprovalStatus.APPROVED &&
        v.product.productStatus === ProductStatus.ACTIVE &&
        v.product.publicationStatus === PublicationStatus.PUBLISHED;

      if (!isSellable) {
        warnings.push({
          itemId: item.id,
          code: CART_ERROR_CODES.CART_VARIANT_UNAVAILABLE,
          message: `${v.product.name} (${v.variantName}) is currently unavailable`,
        });
      } else if (item.quantity > availableQuantity) {
        warnings.push({
          itemId: item.id,
          code: CART_ERROR_CODES.CART_INSUFFICIENT_STOCK,
          message: `Only ${availableQuantity} unit(s) available for ${v.product.name} (${v.variantName})`,
        });
      }

      const lineTotalPaise = v.sellingPricePaise * item.quantity;
      subtotalPaise += lineTotalPaise;
      return {
        id: item.id,
        productVariantId: v.id,
        sku: v.sku,
        productId: v.product.id,
        productName: v.product.name,
        productSlug: v.product.slug,
        variantName: v.variantName,
        packageQuantity: v.packageQuantity,
        packageUnit: v.packageUnit,
        unitSellingPricePaise: v.sellingPricePaise,
        quantity: item.quantity,
        lineTotalPaise,
        availableQuantity,
        inStock: availableQuantity >= item.quantity,
      };
    });

    return {
      cartId: cart.id,
      orderChannel: cart.orderChannel,
      items,
      subtotalPaise,
      originalSubtotalPaise: subtotalPaise,
      totalDiscountPaise: 0,
      discountedSubtotalPaise: subtotalPaise,
      estimatedPayablePaise: subtotalPaise,
      appliedCouponCode: cart.appliedCouponCode,
      appliedPromotions: [],
      warnings,
    };
  }

  async upsertItem(
    identity: CartIdentity,
    dto: UpsertCartItemDto,
    actor?: AuthenticatedActor,
  ) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: dto.productVariantId },
      include: { product: true },
    });
    if (
      !variant ||
      !variant.isActive ||
      variant.approvalStatus !== ApprovalStatus.APPROVED ||
      variant.product.productStatus !== ProductStatus.ACTIVE ||
      variant.product.publicationStatus !== PublicationStatus.PUBLISHED
    ) {
      throw new AppException(
        'Selected product variant is unavailable for purchase',
        HttpStatus.CONFLICT,
        CART_ERROR_CODES.CART_VARIANT_UNAVAILABLE,
      );
    }

    if (
      dto.quantity < variant.minOrderQuantity ||
      (variant.maxOrderQuantity !== null && dto.quantity > variant.maxOrderQuantity)
    ) {
      throw new AppException(
        `Quantity must be between ${variant.minOrderQuantity} and ${variant.maxOrderQuantity ?? 'unlimited'}`,
        HttpStatus.BAD_REQUEST,
        CART_ERROR_CODES.CART_QUANTITY_INVALID,
      );
    }

    const stockMap = await this.inventoryStock.getAvailableQuantityByVariants([variant.id]);
    const available = stockMap.get(variant.id) ?? 0;
    if (available < dto.quantity) {
      throw new AppException(
        `Insufficient stock available (${available} unit(s) remaining)`,
        HttpStatus.CONFLICT,
        CART_ERROR_CODES.CART_INSUFFICIENT_STOCK,
      );
    }

    if (actor?.kind === 'CUSTOMER') {
      return this.promotionService.addOrSetB2cCartItem(actor, {
        productVariantId: dto.productVariantId,
        quantity: dto.quantity,
      });
    }

    const { cart, issuedGuestToken } = await this.resolveOrCreateCart(identity, true);
    await this.prisma.cartItem.upsert({
      where: {
        cartId_productVariantId: {
          cartId: cart!.id,
          productVariantId: dto.productVariantId,
        },
      },
      update: {
        quantity: dto.quantity,
        quotedUnitPricePaise: variant.sellingPricePaise,
      },
      create: {
        cartId: cart!.id,
        productVariantId: dto.productVariantId,
        quantity: dto.quantity,
        quotedUnitPricePaise: variant.sellingPricePaise,
      },
    });

    const view = await this.buildGuestCartView(cart!.id);
    return { ...view, ...(issuedGuestToken ? { guestCartToken: issuedGuestToken } : {}) };
  }

  async updateItemQuantity(
    identity: CartIdentity,
    itemId: string,
    dto: UpdateCartItemQuantityDto,
    actor?: AuthenticatedActor,
  ) {
    const { cart } = await this.resolveOrCreateCart(identity, false);
    if (!cart) {
      throw new AppException(
        'Cart not found',
        HttpStatus.NOT_FOUND,
        CART_ERROR_CODES.CART_NOT_FOUND,
      );
    }
    const existing = await this.prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
      include: { productVariant: { include: { product: true } } },
    });
    if (!existing) {
      throw new AppException(
        'Cart item not found',
        HttpStatus.NOT_FOUND,
        CART_ERROR_CODES.CART_ITEM_NOT_FOUND,
      );
    }

    return this.upsertItem(
      identity,
      { productVariantId: existing.productVariantId, quantity: dto.quantity },
      actor,
    );
  }

  async removeItem(identity: CartIdentity, itemId: string, actor?: AuthenticatedActor) {
    if (actor?.kind === 'CUSTOMER') {
      return this.promotionService.removeB2cCartItem(actor, itemId);
    }

    const { cart } = await this.resolveOrCreateCart(identity, false);
    if (!cart) {
      throw new AppException(
        'Cart not found',
        HttpStatus.NOT_FOUND,
        CART_ERROR_CODES.CART_NOT_FOUND,
      );
    }
    const existing = await this.prisma.cartItem.findFirst({
      where: { id: itemId, cartId: cart.id },
    });
    if (!existing) {
      throw new AppException(
        'Cart item not found',
        HttpStatus.NOT_FOUND,
        CART_ERROR_CODES.CART_ITEM_NOT_FOUND,
      );
    }
    await this.prisma.cartItem.delete({ where: { id: itemId } });
    return this.buildGuestCartView(cart.id);
  }

  async clearCart(identity: CartIdentity) {
    const { cart } = await this.resolveOrCreateCart(identity, false);
    if (!cart) {
      return { cleared: true, itemCount: 0 };
    }
    const deleted = await this.prisma.cartItem.deleteMany({ where: { cartId: cart.id } });
    await this.prisma.cart.update({
      where: { id: cart.id },
      data: { appliedCouponCode: null, appliedCouponId: null, promotionSnapshot: undefined },
    });
    return { cleared: true, itemCount: deleted.count };
  }

  async validateCart(identity: CartIdentity, actor?: AuthenticatedActor) {
    const view = (await this.getCart(identity, actor)) as {
      cartId: string | null;
      items: Array<{
        id?: string;
        productVariantId: string;
        quantity: number;
        availableQuantity?: number;
      }>;
      warnings?: Array<{ itemId?: string; code: string; message: string }>;
    };

    const issues: Array<{ productVariantId: string; code: string; message: string }> = [];
    if (!view.items || view.items.length === 0) {
      issues.push({
        productVariantId: '',
        code: 'CART_EMPTY',
        message: 'Cart is empty',
      });
      return { valid: false, issues, cart: view };
    }

    const variantIds = view.items.map((i) => i.productVariantId);
    const [variants, stockMap] = await Promise.all([
      this.prisma.productVariant.findMany({
        where: { id: { in: variantIds } },
        include: { product: true },
      }),
      this.inventoryStock.getAvailableQuantityByVariants(variantIds),
    ]);
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    for (const item of view.items) {
      const v = variantMap.get(item.productVariantId);
      if (
        !v ||
        !v.isActive ||
        v.approvalStatus !== ApprovalStatus.APPROVED ||
        v.product.productStatus !== ProductStatus.ACTIVE ||
        v.product.publicationStatus !== PublicationStatus.PUBLISHED
      ) {
        issues.push({
          productVariantId: item.productVariantId,
          code: CART_ERROR_CODES.CART_VARIANT_UNAVAILABLE,
          message: 'Product variant is no longer available',
        });
        continue;
      }
      const avail = stockMap.get(v.id) ?? 0;
      if (avail < item.quantity) {
        issues.push({
          productVariantId: v.id,
          code: CART_ERROR_CODES.CART_INSUFFICIENT_STOCK,
          message: `Only ${avail} unit(s) available for ${v.product.name} (${v.variantName})`,
        });
      }
    }

    return { valid: issues.length === 0, issues, cart: view };
  }

  async mergeGuestCart(actor: AuthenticatedActor, dto: MergeGuestCartDto) {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'Only authenticated customers can merge a guest cart',
        HttpStatus.FORBIDDEN,
        CART_ERROR_CODES.CART_PERMISSION_DENIED,
      );
    }

    const guestHash = this.hashGuestToken(dto.guestCartToken);
    const guestCart = await this.prisma.cart.findFirst({
      where: { guestTokenHash: guestHash, status: CartStatus.ACTIVE },
      include: { items: { include: { productVariant: { include: { product: true } } } } },
    });

    if (!guestCart) {
      return this.promotionService.getB2cCart(actor);
    }
    if (guestCart.orderChannel !== OrderChannel.B2C || guestCart.businessProfileId !== null) {
      throw new AppException(
        'Business carts cannot be merged through the B2C cart merge endpoint',
        HttpStatus.CONFLICT,
        CART_ERROR_CODES.CART_MERGE_NOT_ALLOWED,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      let customerCart = await tx.cart.findFirst({
        where: {
          customerId: actor.customerId,
          orderChannel: OrderChannel.B2C,
          status: CartStatus.ACTIVE,
        },
      });
      if (!customerCart) {
        customerCart = await tx.cart.create({
          data: {
            customerId: actor.customerId,
            orderChannel: OrderChannel.B2C,
            status: CartStatus.ACTIVE,
          },
        });
      }

      for (const item of guestCart.items) {
        const v = item.productVariant;
        if (
          !v.isActive ||
          v.approvalStatus !== ApprovalStatus.APPROVED ||
          v.product.productStatus !== ProductStatus.ACTIVE ||
          v.product.publicationStatus !== PublicationStatus.PUBLISHED
        ) {
          continue;
        }
        const existing = await tx.cartItem.findUnique({
          where: {
            cartId_productVariantId: {
              cartId: customerCart.id,
              productVariantId: item.productVariantId,
            },
          },
        });
        const mergedQty = (existing?.quantity ?? 0) + item.quantity;
        if (existing) {
          await tx.cartItem.update({
            where: { id: existing.id },
            data: {
              quantity: v.maxOrderQuantity ? Math.min(mergedQty, v.maxOrderQuantity) : mergedQty,
              quotedUnitPricePaise: v.sellingPricePaise,
            },
          });
        } else {
          await tx.cartItem.create({
            data: {
              cartId: customerCart.id,
              productVariantId: item.productVariantId,
              quantity: v.maxOrderQuantity ? Math.min(mergedQty, v.maxOrderQuantity) : mergedQty,
              quotedUnitPricePaise: v.sellingPricePaise,
            },
          });
        }
      }

      await tx.cart.update({
        where: { id: guestCart.id },
        data: { status: CartStatus.CONVERTED },
      });
    });

    return this.promotionService.getB2cCart(actor);
  }

  // Wishlist operations
  private async getOrCreateWishlist(customerId: string) {
    let wl = await this.prisma.wishlist.findFirst({
      where: { customerId, name: 'Saved Items' },
    });
    if (!wl) {
      wl = await this.prisma.wishlist.create({
        data: { customerId, name: 'Saved Items' },
      });
    }
    return wl;
  }

  async getWishlist(actor: AuthenticatedActor) {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'Wishlist is available only to authenticated customers',
        HttpStatus.FORBIDDEN,
        CART_ERROR_CODES.CART_PERMISSION_DENIED,
      );
    }
    const wl = await this.getOrCreateWishlist(actor.customerId);
    const items = await this.prisma.wishlistItem.findMany({
      where: { wishlistId: wl.id },
      include: {
        product: {
          include: {
            images: { orderBy: [{ isPrimary: 'desc' }, { displayOrder: 'asc' }], take: 1 },
            variants: {
              where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
              orderBy: { sellingPricePaise: 'asc' },
            },
          },
        },
      },
      orderBy: { addedAt: 'desc' },
    });
    return {
      wishlistId: wl.id,
      name: wl.name,
      items: items.map((item) => ({
        id: item.id,
        productId: item.productId,
        addedAt: item.addedAt,
        product: {
          id: item.product.id,
          name: item.product.name,
          slug: item.product.slug,
          shortDescription: item.product.shortDescription,
          primaryImage: item.product.images[0]
            ? {
                storageKey: item.product.images[0].storageKey,
                altText: item.product.images[0].altText,
              }
            : null,
          variants: item.product.variants.map((v) => ({
            id: v.id,
            sku: v.sku,
            variantName: v.variantName,
            sellingPricePaise: v.sellingPricePaise,
          })),
        },
      })),
    };
  }

  async addWishlistItem(actor: AuthenticatedActor, dto: AddWishlistItemDto) {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'Wishlist is available only to authenticated customers',
        HttpStatus.FORBIDDEN,
        CART_ERROR_CODES.CART_PERMISSION_DENIED,
      );
    }
    const product = await this.prisma.product.findFirst({
      where: {
        id: dto.productId,
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
      },
    });
    if (!product) {
      throw new AppException(
        'Product is not available',
        HttpStatus.NOT_FOUND,
        CART_ERROR_CODES.WISHLIST_PRODUCT_UNAVAILABLE,
      );
    }
    const wl = await this.getOrCreateWishlist(actor.customerId);
    await this.prisma.wishlistItem.upsert({
      where: {
        wishlistId_productId: { wishlistId: wl.id, productId: dto.productId },
      },
      update: {},
      create: { wishlistId: wl.id, productId: dto.productId },
    });
    return this.getWishlist(actor);
  }

  async removeWishlistItem(actor: AuthenticatedActor, itemId: string) {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'Wishlist is available only to authenticated customers',
        HttpStatus.FORBIDDEN,
        CART_ERROR_CODES.CART_PERMISSION_DENIED,
      );
    }
    const wl = await this.getOrCreateWishlist(actor.customerId);
    const existing = await this.prisma.wishlistItem.findFirst({
      where: { id: itemId, wishlistId: wl.id },
    });
    if (!existing) {
      throw new AppException(
        'Wishlist item not found',
        HttpStatus.NOT_FOUND,
        CART_ERROR_CODES.WISHLIST_ITEM_NOT_FOUND,
      );
    }
    await this.prisma.wishlistItem.delete({ where: { id: itemId } });
    return this.getWishlist(actor);
  }

  async moveWishlistItemToCart(
    actor: AuthenticatedActor,
    itemId: string,
    dto: MoveWishlistToCartDto,
  ) {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'Wishlist is available only to authenticated customers',
        HttpStatus.FORBIDDEN,
        CART_ERROR_CODES.CART_PERMISSION_DENIED,
      );
    }
    const wl = await this.getOrCreateWishlist(actor.customerId);
    const existing = await this.prisma.wishlistItem.findFirst({
      where: { id: itemId, wishlistId: wl.id },
      include: {
        product: {
          include: {
            variants: {
              where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
              orderBy: { sellingPricePaise: 'asc' },
            },
          },
        },
      },
    });
    if (!existing) {
      throw new AppException(
        'Wishlist item not found',
        HttpStatus.NOT_FOUND,
        CART_ERROR_CODES.WISHLIST_ITEM_NOT_FOUND,
      );
    }

    const chosenVariant = dto.productVariantId
      ? existing.product.variants.find((v) => v.id === dto.productVariantId)
      : existing.product.variants[0];
    if (!chosenVariant) {
      throw new AppException(
        'No active variant found for this wishlist product',
        HttpStatus.CONFLICT,
        CART_ERROR_CODES.CART_VARIANT_UNAVAILABLE,
      );
    }

    const cart = await this.upsertItem(
      { customerId: actor.customerId },
      { productVariantId: chosenVariant.id, quantity: dto.quantity ?? 1 },
      actor,
    );
    await this.prisma.wishlistItem.delete({ where: { id: itemId } });
    return cart;
  }
}
