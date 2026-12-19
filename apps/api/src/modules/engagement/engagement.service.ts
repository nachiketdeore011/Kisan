import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  OrderStatus,
  ProductReviewStatus,
  ProductStatus,
  PublicationStatus,
} from '../../generated/prisma/client';
import { MinioObjectStorageService } from '../../shared/storage/minio-object-storage.service';
import { ENGAGEMENT_ERROR_CODES } from './engagement-errors';
import type {
  AdminReviewsQueryDto,
  CreateProductReviewDto,
  ReviewModerationDecisionDto,
  UpdateProductReviewDto,
} from './dto/engagement.dto';

const ALLOWED_REVIEW_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_REVIEW_IMAGE_BYTES = 4 * 1024 * 1024;
const QUALIFYING_ORDER_STATUSES = new Set<OrderStatus>([
  OrderStatus.DELIVERED,
  OrderStatus.COMPLETED,
]);

export function computeReviewAggregate(ratings: number[]) {
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  if (ratings.length === 0) {
    return { averageRating: 0, totalReviews: 0, distribution };
  }
  let sum = 0;
  for (const r of ratings) {
    if (r >= 1 && r <= 5) {
      distribution[r as 1 | 2 | 3 | 4 | 5] += 1;
      sum += r;
    }
  }
  const averageRating = Math.round((sum / ratings.length) * 10) / 10;
  return { averageRating, totalReviews: ratings.length, distribution };
}

@Injectable()
export class EngagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly objectStorage: MinioObjectStorageService,
  ) {}

  private requireCustomer(actor: AuthenticatedActor): { userId: string; customerId: string } {
    if (actor.kind !== 'CUSTOMER') {
      throw new AppException(
        'Customer authentication is required',
        HttpStatus.FORBIDDEN,
        ENGAGEMENT_ERROR_CODES.ENGAGEMENT_PERMISSION_DENIED,
      );
    }
    return { userId: actor.userId, customerId: actor.customerId };
  }

  private requireModerator(actor: AuthenticatedActor): Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind !== 'STAFF' || !actor.permissions.includes('reviews.moderate')) {
      throw new AppException(
        'Missing required permission: reviews.moderate',
        HttpStatus.FORBIDDEN,
        ENGAGEMENT_ERROR_CODES.ENGAGEMENT_PERMISSION_DENIED,
      );
    }
    return actor;
  }

  // Recently Viewed
  async recordRecentlyViewed(actor: AuthenticatedActor, productId: string) {
    const { customerId } = this.requireCustomer(actor);
    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
      },
      select: { id: true },
    });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        ENGAGEMENT_ERROR_CODES.RECENTLY_VIEWED_PRODUCT_NOT_FOUND,
      );
    }

    const now = new Date();
    await this.prisma.recentlyViewedProduct.upsert({
      where: { customerId_productId: { customerId, productId } },
      update: { viewedAt: now },
      create: { customerId, productId, viewedAt: now },
    });
    return { recorded: true, productId, viewedAt: now.toISOString() };
  }

  async listRecentlyViewed(actor: AuthenticatedActor) {
    const { customerId } = this.requireCustomer(actor);
    const items = await this.prisma.recentlyViewedProduct.findMany({
      where: {
        customerId,
        product: {
          productStatus: ProductStatus.ACTIVE,
          publicationStatus: PublicationStatus.PUBLISHED,
        },
      },
      include: {
        product: {
          include: {
            category: { select: { name: true, slug: true } },
            images: { orderBy: [{ isPrimary: 'desc' }, { displayOrder: 'asc' }], take: 1 },
            variants: {
              where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
              orderBy: { sellingPricePaise: 'asc' },
              take: 1,
            },
          },
        },
      },
      orderBy: { viewedAt: 'desc' },
      take: 20,
    });

    return {
      items: items.map((entry) => ({
        productId: entry.productId,
        viewedAt: entry.viewedAt.toISOString(),
        product: {
          id: entry.product.id,
          name: entry.product.name,
          slug: entry.product.slug,
          shortDescription: entry.product.shortDescription,
          category: entry.product.category,
          primaryImage: entry.product.images[0]
            ? {
                storageKey: entry.product.images[0].storageKey,
                altText: entry.product.images[0].altText,
              }
            : null,
          minPricePaise: entry.product.variants[0]?.sellingPricePaise ?? null,
        },
      })),
    };
  }

  async clearRecentlyViewed(actor: AuthenticatedActor) {
    const { customerId } = this.requireCustomer(actor);
    const result = await this.prisma.recentlyViewedProduct.deleteMany({ where: { customerId } });
    return { cleared: true, count: result.count };
  }

  // Public product reviews with authoritative aggregation
  async listApprovedProductReviews(productId: string) {
    const approved = await this.prisma.productReview.findMany({
      where: { productId, moderationStatus: ProductReviewStatus.APPROVED },
      include: {
        customer: { select: { fullName: true } },
        images: { select: { id: true, storageKey: true, originalFilename: true, mimeType: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const summary = computeReviewAggregate(approved.map((r) => r.rating));
    return {
      productId,
      summary: {
        ...summary,
        verifiedReviewCount: approved.filter((r) => r.isVerifiedPurchase).length,
      },
      items: approved.map((r) => ({
        id: r.id,
        rating: r.rating,
        title: r.title,
        body: r.body,
        authorName: r.customer.fullName,
        isVerifiedPurchase: r.isVerifiedPurchase,
        createdAt: r.createdAt.toISOString(),
        images: r.images,
      })),
    };
  }

  async submitProductReview(
    actor: AuthenticatedActor,
    productId: string,
    dto: CreateProductReviewDto,
  ) {
    const { userId, customerId } = this.requireCustomer(actor);

    // Verify customer owns the order, order is COMPLETED/DELIVERED, and contains this product
    const order = await this.prisma.customerOrder.findFirst({
      where: { id: dto.orderId, customerId },
      include: {
        items: {
          include: { productVariant: { select: { productId: true } } },
        },
      },
    });

    if (!order || !QUALIFYING_ORDER_STATUSES.has(order.orderStatus)) {
      throw new AppException(
        'Reviews are allowed only for your completed or delivered orders containing this product',
        HttpStatus.FORBIDDEN,
        ENGAGEMENT_ERROR_CODES.REVIEW_NOT_ELIGIBLE,
      );
    }

    const matchingItem = order.items.find((item) => {
      const snap = item.productSnapshot as { productId?: string } | null;
      return item.productVariant?.productId === productId || snap?.productId === productId;
    });
    if (!matchingItem) {
      throw new AppException(
        'This order does not contain the specified product',
        HttpStatus.FORBIDDEN,
        ENGAGEMENT_ERROR_CODES.REVIEW_NOT_ELIGIBLE,
      );
    }

    const duplicate = await this.prisma.productReview.findUnique({
      where: { customerId_productId_orderId: { customerId, productId, orderId: order.id } },
    });
    if (duplicate) {
      throw new AppException(
        'You have already submitted a review for this product from this order',
        HttpStatus.CONFLICT,
        ENGAGEMENT_ERROR_CODES.REVIEW_ALREADY_EXISTS,
      );
    }

    const uploadedImages: Array<{
      bucketName: string;
      storageKey: string;
      originalFilename: string;
      mimeType: string;
      fileSizeBytes: number;
      sha256Checksum: string;
    }> = [];

    for (const img of dto.images ?? []) {
      if (!ALLOWED_REVIEW_IMAGE_TYPES.has(img.mimeType)) {
        throw new AppException(
          'Only JPEG, PNG, and WebP images are permitted for reviews',
          HttpStatus.BAD_REQUEST,
          ENGAGEMENT_ERROR_CODES.REVIEW_IMAGE_INVALID,
        );
      }
      const buffer = Buffer.from(img.contentBase64, 'base64');
      if (buffer.length === 0 || buffer.length > MAX_REVIEW_IMAGE_BYTES) {
        throw new AppException(
          'Review image must be between 1 byte and 4 MB',
          HttpStatus.BAD_REQUEST,
          ENGAGEMENT_ERROR_CODES.REVIEW_IMAGE_INVALID,
        );
      }
      const sha256 = createHash('sha256').update(buffer).digest('hex');
      const ext = img.mimeType === 'image/png' ? 'png' : img.mimeType === 'image/webp' ? 'webp' : 'jpg';
      const bucketName = this.objectStorage.getDefaultSupportBucket();
      const storageKey = `reviews/${productId}/${randomUUID()}.${ext}`;
      await this.objectStorage.putPrivateBinaryObject({
        bucketName,
        objectKey: storageKey,
        buffer,
        contentType: img.mimeType,
        sha256Checksum: sha256,
        errorCode: ENGAGEMENT_ERROR_CODES.REVIEW_IMAGE_INVALID,
      });
      uploadedImages.push({
        bucketName,
        storageKey,
        originalFilename: img.originalFilename.trim(),
        mimeType: img.mimeType,
        fileSizeBytes: buffer.length,
        sha256Checksum: sha256,
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const review = await tx.productReview.create({
        data: {
          productId,
          productVariantId: dto.productVariantId ?? matchingItem.productVariantId ?? null,
          customerId,
          orderId: order.id,
          orderItemId: matchingItem.id,
          rating: dto.rating,
          title: dto.title.trim(),
          body: dto.body.trim(),
          isVerifiedPurchase: true,
          moderationStatus: ProductReviewStatus.PENDING_MODERATION,
          images: { create: uploadedImages },
        },
        include: { images: true },
      });
      await tx.productReviewAuditEvent.create({
        data: {
          reviewId: review.id,
          action: 'SUBMITTED',
          previousStatus: null,
          newStatus: ProductReviewStatus.PENDING_MODERATION,
          actorUserId: userId,
        },
      });
      return review;
    });
  }

  async updateOwnReview(
    actor: AuthenticatedActor,
    reviewId: string,
    dto: UpdateProductReviewDto,
  ) {
    const { userId, customerId } = this.requireCustomer(actor);
    const existing = await this.prisma.productReview.findFirst({
      where: { id: reviewId, customerId },
    });
    if (!existing) {
      throw new AppException(
        'Review not found',
        HttpStatus.NOT_FOUND,
        ENGAGEMENT_ERROR_CODES.REVIEW_NOT_FOUND,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.productReview.update({
        where: { id: reviewId },
        data: {
          ...(dto.rating !== undefined ? { rating: dto.rating } : {}),
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.body !== undefined ? { body: dto.body.trim() } : {}),
          moderationStatus: ProductReviewStatus.PENDING_MODERATION,
        },
      });
      await tx.productReviewAuditEvent.create({
        data: {
          reviewId,
          action: 'CUSTOMER_EDITED_REQUEUED',
          previousStatus: existing.moderationStatus,
          newStatus: ProductReviewStatus.PENDING_MODERATION,
          actorUserId: userId,
        },
      });
      return updated;
    });
  }

  async deleteOwnReview(actor: AuthenticatedActor, reviewId: string) {
    const { userId, customerId } = this.requireCustomer(actor);
    const existing = await this.prisma.productReview.findFirst({
      where: { id: reviewId, customerId },
    });
    if (!existing) {
      throw new AppException(
        'Review not found',
        HttpStatus.NOT_FOUND,
        ENGAGEMENT_ERROR_CODES.REVIEW_NOT_FOUND,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.productReview.update({
        where: { id: reviewId },
        data: { moderationStatus: ProductReviewStatus.HIDDEN },
      });
      await tx.productReviewAuditEvent.create({
        data: {
          reviewId,
          action: 'CUSTOMER_WITHDRAWN',
          previousStatus: existing.moderationStatus,
          newStatus: ProductReviewStatus.HIDDEN,
          actorUserId: userId,
        },
      });
    });
    return { deleted: true, id: reviewId };
  }

  async reportReview(productId: string, reviewId: string) {
    const existing = await this.prisma.productReview.findFirst({
      where: { id: reviewId, productId, moderationStatus: ProductReviewStatus.APPROVED },
    });
    if (!existing) {
      throw new AppException(
        'Review not found',
        HttpStatus.NOT_FOUND,
        ENGAGEMENT_ERROR_CODES.REVIEW_NOT_FOUND,
      );
    }
    const updated = await this.prisma.productReview.update({
      where: { id: reviewId },
      data: { reportCount: { increment: 1 } },
      select: { id: true, reportCount: true },
    });
    return { reported: true, ...updated };
  }

  // Admin Moderation
  async listAdminReviews(actor: AuthenticatedActor, query: AdminReviewsQueryDto) {
    this.requireModerator(actor);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;
    const where = query.status ? { moderationStatus: query.status } : {};

    const [items, total] = await Promise.all([
      this.prisma.productReview.findMany({
        where,
        include: {
          product: { select: { id: true, name: true, slug: true } },
          customer: { select: { id: true, fullName: true } },
          images: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.productReview.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getAdminReviewById(actor: AuthenticatedActor, reviewId: string) {
    this.requireModerator(actor);
    const review = await this.prisma.productReview.findUnique({
      where: { id: reviewId },
      include: {
        product: { select: { id: true, name: true, slug: true } },
        customer: { select: { id: true, fullName: true } },
        images: true,
        auditEvents: { orderBy: { recordedAt: 'asc' } },
      },
    });
    if (!review) {
      throw new AppException(
        'Review not found',
        HttpStatus.NOT_FOUND,
        ENGAGEMENT_ERROR_CODES.REVIEW_NOT_FOUND,
      );
    }
    return review;
  }

  async moderateReview(
    actor: AuthenticatedActor,
    reviewId: string,
    targetStatus: ProductReviewStatus,
    dto: ReviewModerationDecisionDto,
  ) {
    const staff = this.requireModerator(actor);
    const existing = await this.prisma.productReview.findUnique({ where: { id: reviewId } });
    if (!existing) {
      throw new AppException(
        'Review not found',
        HttpStatus.NOT_FOUND,
        ENGAGEMENT_ERROR_CODES.REVIEW_NOT_FOUND,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.productReview.update({
        where: { id: reviewId },
        data: {
          moderationStatus: targetStatus,
          moderatedByUserId: staff.userId,
          moderatedAt: new Date(),
          ...(targetStatus === ProductReviewStatus.REJECTED && dto.reason
            ? { rejectionReason: dto.reason.trim() }
            : {}),
        },
      });
      await tx.productReviewAuditEvent.create({
        data: {
          reviewId,
          action: `MODERATED_${targetStatus}`,
          previousStatus: existing.moderationStatus,
          newStatus: targetStatus,
          actorUserId: staff.userId,
          reason: dto.reason?.trim() || null,
        },
      });
      return updated;
    });
  }
}
