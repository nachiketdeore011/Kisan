import { createHash } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import {
  CartStatus,
  FulfilmentType,
  GuestOtpVerificationStatus,
  OrderAddressType,
  OrderStatus,
  OrderStatusActorType,
  OrderType,
  PackageUnit,
  ProductStatus,
  PublicationStatus,
  UserType,
} from '../src/generated/prisma/client';

describe('Task 9 Cart, Wishlist & Customer Order Schema (PostgreSQL integration)', () => {
  let prisma: PrismaService;
  let closeModule: () => Promise<void>;

  const createdOrderIds: string[] = [];
  const createdCartIds: string[] = [];
  const createdWishlistIds: string[] = [];
  const createdWarehouseIds: string[] = [];
  const createdVariantIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdCategoryIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    closeModule = () => moduleRef.close();
    await prisma.$connect();
  });

  afterAll(async () => {
    if (createdOrderIds.length > 0) {
      await prisma.orderFulfilment.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.orderStatusHistory.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.orderAddress.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.orderItem.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.notification.deleteMany({
        where: { orderId: { in: createdOrderIds } },
      });
      await prisma.customerOrder.deleteMany({
        where: { id: { in: createdOrderIds } },
      });
    }
    if (createdCartIds.length > 0) {
      await prisma.cart.deleteMany({
        where: { id: { in: createdCartIds } },
      });
    }
    if (createdWishlistIds.length > 0) {
      await prisma.wishlist.deleteMany({
        where: { id: { in: createdWishlistIds } },
      });
    }
    if (createdWarehouseIds.length > 0) {
      await prisma.warehouse.deleteMany({
        where: { id: { in: createdWarehouseIds } },
      });
    }
    if (createdVariantIds.length > 0) {
      await prisma.productVariant.deleteMany({
        where: { id: { in: createdVariantIds } },
      });
    }
    if (createdProductIds.length > 0) {
      await prisma.product.deleteMany({
        where: { id: { in: createdProductIds } },
      });
    }
    if (createdCategoryIds.length > 0) {
      await prisma.category.deleteMany({
        where: { id: { in: createdCategoryIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.customerAddress.deleteMany({
        where: { customer: { userId: { in: createdUserIds } } },
      });
      await prisma.customerProfile.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await closeModule();
  });

  it('enforces registered & guest cart ownership, duplicate item prevention, quantity limits, and wishlist uniqueness', async () => {
    const suffix = Date.now().toString().slice(-6);

    const staffUser = await prisma.user.create({
      data: {
        mobileNumber: `+919400${suffix}1`,
        userType: UserType.STAFF,
      },
    });
    createdUserIds.push(staffUser.id);

    const customerUser = await prisma.user.create({
      data: {
        mobileNumber: `+919400${suffix}2`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Cart Customer',
          },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(customerUser.id);
    const customerId = customerUser.customerProfile!.id;

    const category = await prisma.category.create({
      data: {
        name: `[DEV-TEST] Cart Category ${suffix}`,
        slug: `dev-test-cart-cat-${suffix}`,
      },
    });
    createdCategoryIds.push(category.id);

    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        name: `[DEV-TEST] Cart Test Product ${suffix}`,
        slug: `dev-test-cart-prod-${suffix}`,
        shortDescription: 'Dev test cart product.',
        description: 'Dev test cart product description.',
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        createdByUserId: staffUser.id,
      },
    });
    createdProductIds.push(product.id);

    const variant = await prisma.productVariant.create({
      data: {
        productId: product.id,
        sku: `DEV-CART-${suffix}-500G`,
        variantName: '500 g',
        packageQuantity: 500,
        packageUnit: PackageUnit.G,
        sellingPricePaise: 25000,
      },
    });
    createdVariantIds.push(variant.id);

    // Cart cannot have both customerId and guestTokenHash
    const guestHash = createHash('sha256').update(`guest-token-${suffix}`).digest('hex');
    await expect(
      prisma.cart.create({
        data: {
          customerId,
          guestTokenHash: guestHash,
          expiresAt: new Date(Date.now() + 3600_000),
        },
      }),
    ).rejects.toThrow();

    // Guest cart without expiry must fail
    await expect(
      prisma.cart.create({
        data: {
          guestTokenHash: guestHash,
        },
      }),
    ).rejects.toThrow();

    const guestCart = await prisma.cart.create({
      data: {
        guestTokenHash: guestHash,
        status: CartStatus.ACTIVE,
        expiresAt: new Date(Date.now() + 7 * 24 * 3600_000),
      },
    });
    createdCartIds.push(guestCart.id);

    // Registered customer cart + duplicate active cart prevention
    const customerCart = await prisma.cart.create({
      data: {
        customerId,
        status: CartStatus.ACTIVE,
      },
    });
    createdCartIds.push(customerCart.id);

    await expect(
      prisma.cart.create({
        data: {
          customerId,
          status: CartStatus.ACTIVE,
        },
      }),
    ).rejects.toThrow();

    // Cart item bounds and duplicate variant prevention
    await expect(
      prisma.cartItem.create({
        data: {
          cartId: customerCart.id,
          productVariantId: variant.id,
          quantity: 0,
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.cartItem.create({
        data: {
          cartId: customerCart.id,
          productVariantId: variant.id,
          quantity: 101,
        },
      }),
    ).rejects.toThrow();

    await prisma.cartItem.create({
      data: {
        cartId: customerCart.id,
        productVariantId: variant.id,
        quantity: 2,
      },
    });

    await expect(
      prisma.cartItem.create({
        data: {
          cartId: customerCart.id,
          productVariantId: variant.id,
          quantity: 3,
        },
      }),
    ).rejects.toThrow();

    // Wishlist uniqueness
    const wishlist = await prisma.wishlist.create({
      data: {
        customerId,
        name: '[DEV-TEST] Favorites',
      },
    });
    createdWishlistIds.push(wishlist.id);

    await prisma.wishlistItem.create({
      data: {
        wishlistId: wishlist.id,
        productId: product.id,
      },
    });

    await expect(
      prisma.wishlistItem.create({
        data: {
          wishlistId: wishlist.id,
          productId: product.id,
        },
      }),
    ).rejects.toThrow();
  });

  it('preserves immutable historical order & address snapshots and enforces monetary, Sunday preorder, and status history constraints', async () => {
    const suffix = (Date.now() + 3).toString().slice(-6);

    const staffUser = await prisma.user.create({
      data: {
        mobileNumber: `+919300${suffix}1`,
        userType: UserType.STAFF,
      },
    });
    createdUserIds.push(staffUser.id);

    const customerUser = await prisma.user.create({
      data: {
        mobileNumber: `+919300${suffix}2`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Order Customer',
          },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(customerUser.id);
    const customerId = customerUser.customerProfile!.id;

    const customerAddr = await prisma.customerAddress.create({
      data: {
        customerId,
        addressName: '[DEV-TEST] Home',
        recipientName: '[DEV-TEST] Initial Recipient',
        recipientPhone: `+919300${suffix}2`,
        addressLine1: '10 Original Street',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422001',
        isDefault: true,
      },
    });

    const category = await prisma.category.create({
      data: {
        name: `[DEV-TEST] Order Category ${suffix}`,
        slug: `dev-test-order-cat-${suffix}`,
      },
    });
    createdCategoryIds.push(category.id);

    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        name: `[DEV-TEST] Original Product Name ${suffix}`,
        slug: `dev-test-order-prod-${suffix}`,
        shortDescription: 'Original short description.',
        description: 'Original long description.',
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        createdByUserId: staffUser.id,
      },
    });
    createdProductIds.push(product.id);

    const variant = await prisma.productVariant.create({
      data: {
        productId: product.id,
        sku: `DEV-ORD-${suffix}-1L`,
        variantName: '1 L Bottle',
        packageQuantity: 1,
        packageUnit: PackageUnit.L,
        sellingPricePaise: 40000,
      },
    });
    createdVariantIds.push(variant.id);

    // Mismatched total equation must fail
    await expect(
      prisma.customerOrder.create({
        data: {
          orderNumber: `DEV-ORD-BAD-${suffix}`,
          customerId,
          orderType: OrderType.DAILY,
          orderStatus: OrderStatus.PENDING_PAYMENT,
          productSubtotalPaise: 80000,
          totalPayablePaise: 70000,
        },
      }),
    ).rejects.toThrow();

    // Sunday preorder without required targetSundayDate/cutoff must fail
    await expect(
      prisma.customerOrder.create({
        data: {
          orderNumber: `DEV-ORD-SUNBAD-${suffix}`,
          customerId,
          orderType: OrderType.SUNDAY_PREORDER,
          orderStatus: OrderStatus.PENDING_PAYMENT,
          productSubtotalPaise: 80000,
          totalPayablePaise: 80000,
        },
      }),
    ).rejects.toThrow();

    // Valid registered HOME_DELIVERY order with snapshots
    const order = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-ORD-${suffix}-A1`,
        idempotencyKey: `dev-idem-${suffix}-1`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        productSubtotalPaise: 80000,
        discountAmountPaise: 5000,
        taxAmountPaise: 0,
        packagingFeePaise: 2000,
        deliveryFeePaise: 3000,
        totalPayablePaise: 80000,
        items: {
          create: {
            productVariantId: variant.id,
            skuSnapshot: variant.sku,
            productNameSnapshot: product.name,
            variantNameSnapshot: variant.variantName,
            packageSizeSnapshot: '1 L',
            unitSellingPricePaise: 40000,
            quantity: 2,
            lineSubtotalPaise: 80000,
            discountAllocationPaise: 5000,
            taxAmountPaise: 0,
            finalLineTotalPaise: 75000,
            productSnapshot: {
              name: product.name,
              sku: variant.sku,
              unitPricePaise: 40000,
            },
          },
        },
        addressSnapshot: {
          create: {
            recipientName: customerAddr.recipientName,
            mobileNumber: customerAddr.recipientPhone,
            addressLine1: customerAddr.addressLine1,
            city: customerAddr.city,
            state: customerAddr.state,
            pinCode: customerAddr.pinCode,
            country: customerAddr.country,
            addressType: OrderAddressType.HOME_DELIVERY,
          },
        },
        fulfilment: {
          create: {
            fulfilmentType: FulfilmentType.HOME_DELIVERY,
          },
        },
        statusHistory: {
          create: {
            previousStatus: null,
            newStatus: OrderStatus.PENDING_PAYMENT,
            statusReason: 'Order created awaiting payment',
            actorType: OrderStatusActorType.CUSTOMER,
            actorUserId: customerUser.id,
          },
        },
      },
      include: {
        items: true,
        addressSnapshot: true,
        statusHistory: true,
      },
    });
    createdOrderIds.push(order.id);

    // Mutate catalog product/variant and customer address after order placement
    await prisma.product.update({
      where: { id: product.id },
      data: { name: `[DEV-TEST] Renamed Product ${suffix}` },
    });
    await prisma.productVariant.update({
      where: { id: variant.id },
      data: { sellingPricePaise: 55000 },
    });
    await prisma.customerAddress.update({
      where: { id: customerAddr.id },
      data: { addressLine1: '99 Changed Later Ave', city: 'Pune' },
    });

    const reloadedOrder = await prisma.customerOrder.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true, addressSnapshot: true },
    });
    expect(reloadedOrder.items[0]!.productNameSnapshot).toBe(
      `[DEV-TEST] Original Product Name ${suffix}`,
    );
    expect(reloadedOrder.items[0]!.unitSellingPricePaise).toBe(40000);
    expect(reloadedOrder.addressSnapshot!.addressLine1).toBe('10 Original Street');
    expect(reloadedOrder.addressSnapshot!.city).toBe('Nashik');

    // Immutability triggers block updates on order_items, order_addresses, order_status_history
    await expect(
      prisma.orderItem.update({
        where: { id: order.items[0]!.id },
        data: { unitSellingPricePaise: 10000 },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.orderAddress.update({
        where: { id: order.addressSnapshot!.id },
        data: { city: 'Mumbai' },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.orderStatusHistory.update({
        where: { id: order.statusHistory[0]!.id },
        data: { statusReason: 'Tampered' },
      }),
    ).rejects.toThrow();

    // Valid guest SUNDAY_PREORDER with COMPANY_PICKUP (no OrderAddress required)
    const warehouse = await prisma.warehouse.create({
      data: {
        name: '[DEV-TEST] Pickup Hub',
        warehouseCode: `DEV-PICK-${suffix}`,
        address: 'College Road',
        city: 'Nashik',
        state: 'Maharashtra',
        pinCode: '422005',
        contactNumber: `+919300${suffix}9`,
      },
    });
    createdWarehouseIds.push(warehouse.id);

    const guestPreorder = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-SUN-${suffix}-G1`,
        guestName: '[DEV-TEST] Guest Buyer',
        guestMobileNumber: `+919300${suffix}8`,
        guestOtpVerificationStatus: GuestOtpVerificationStatus.VERIFIED,
        guestOtpVerifiedAt: new Date(),
        orderType: OrderType.SUNDAY_PREORDER,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        targetSundayDate: new Date('2026-12-20T00:00:00.000Z'),
        preorderCutoffAt: new Date('2026-12-18T14:30:00.000Z'),
        preorderCreatedAt: new Date(),
        productSubtotalPaise: 40000,
        totalPayablePaise: 40000,
        fulfilment: {
          create: {
            fulfilmentType: FulfilmentType.COMPANY_PICKUP,
            pickupWarehouseId: warehouse.id,
            pickupLocationSnapshot: { name: warehouse.name, city: warehouse.city },
          },
        },
      },
      include: { addressSnapshot: true, fulfilment: true },
    });
    createdOrderIds.push(guestPreorder.id);

    expect(guestPreorder.businessTimezone).toBe('Asia/Kolkata');
    expect(guestPreorder.addressSnapshot).toBeNull();
    expect(guestPreorder.fulfilment?.fulfilmentType).toBe(FulfilmentType.COMPANY_PICKUP);
  });
});
