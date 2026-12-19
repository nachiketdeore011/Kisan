import { HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  Prisma,
  ProductClaimType,
  ProductImageType,
  ProductStatus,
  PublicationStatus,
  VerificationStatus,
} from '../../generated/prisma/client';
import { MinioObjectStorageService } from '../../shared/storage/minio-object-storage.service';
import { CATALOGUE_PERMISSIONS, CatalogueAccessPolicy } from './catalogue-access.policy';
import { CATALOGUE_ERROR_CODES } from './catalogue-errors';
import type {
  AdminProductQueryDto,
  CreateCategoryDto,
  CreateProductCertificateDto,
  CreateProductClaimDto,
  CreateProductDto,
  CreateVariantDto,
  DecidePriceProposalDto,
  ProposePriceChangeDto,
  RejectProductDto,
  UpdateCategoryDto,
  UpdateProductDto,
  UpdateVariantDto,
  UploadProductImageDto,
} from './dto/catalogue.dto';

const ALLOWED_IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

@Injectable()
export class CatalogueAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly accessPolicy: CatalogueAccessPolicy,
    private readonly objectStorage: MinioObjectStorageService,
  ) {}

  async listCategories(actor: AuthenticatedActor) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.READ);
    return this.prisma.category.findMany({
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { products: true, children: true } } },
    });
  }

  async createCategory(actor: AuthenticatedActor, dto: CreateCategoryDto) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);

    const existingSlug = await this.prisma.category.findUnique({ where: { slug: dto.slug } });
    if (existingSlug) {
      throw new AppException(
        'A category with this slug already exists',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_SLUG_EXISTS,
      );
    }

    if (dto.parentId) {
      const parent = await this.prisma.category.findUnique({ where: { id: dto.parentId } });
      if (!parent) {
        throw new AppException(
          'Parent category not found',
          HttpStatus.NOT_FOUND,
          CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_NOT_FOUND,
        );
      }
    }

    return this.prisma.category.create({
      data: {
        name: dto.name.trim(),
        slug: dto.slug.trim().toLowerCase(),
        description: dto.description?.trim() || null,
        parentId: dto.parentId ?? null,
        displayOrder: dto.displayOrder ?? 0,
        isActive: dto.isActive ?? true,
        isVisible: dto.isVisible ?? true,
        seoTitle: dto.seoTitle?.trim() || null,
        seoDescription: dto.seoDescription?.trim() || null,
      },
    });
  }

  async updateCategory(actor: AuthenticatedActor, categoryId: string, dto: UpdateCategoryDto) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);

    const existing = await this.prisma.category.findUnique({ where: { id: categoryId } });
    if (!existing) {
      throw new AppException(
        'Category not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_NOT_FOUND,
      );
    }

    if (dto.slug && dto.slug !== existing.slug) {
      const conflict = await this.prisma.category.findUnique({ where: { slug: dto.slug } });
      if (conflict) {
        throw new AppException(
          'A category with this slug already exists',
          HttpStatus.CONFLICT,
          CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_SLUG_EXISTS,
        );
      }
    }

    if (dto.parentId !== undefined && dto.parentId !== null) {
      if (dto.parentId === categoryId) {
        throw new AppException(
          'A category cannot be its own parent',
          HttpStatus.CONFLICT,
          CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_CYCLE,
        );
      }
      await this.assertNoCategoryCycle(categoryId, dto.parentId);
    }

    return this.prisma.category.update({
      where: { id: categoryId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.slug !== undefined ? { slug: dto.slug.trim().toLowerCase() } : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() || null } : {}),
        ...(dto.parentId !== undefined ? { parentId: dto.parentId } : {}),
        ...(dto.displayOrder !== undefined ? { displayOrder: dto.displayOrder } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        ...(dto.isVisible !== undefined ? { isVisible: dto.isVisible } : {}),
        ...(dto.seoTitle !== undefined ? { seoTitle: dto.seoTitle.trim() || null } : {}),
        ...(dto.seoDescription !== undefined
          ? { seoDescription: dto.seoDescription.trim() || null }
          : {}),
      },
    });
  }

  private async assertNoCategoryCycle(categoryId: string, candidateParentId: string): Promise<void> {
    let cursor: string | null = candidateParentId;
    const visited = new Set<string>([categoryId]);

    while (cursor) {
      if (visited.has(cursor)) {
        throw new AppException(
          'Assigning this parent category would create a circular hierarchy',
          HttpStatus.CONFLICT,
          CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_CYCLE,
        );
      }
      visited.add(cursor);
      const node: { parentId: string | null } | null = await this.prisma.category.findUnique({
        where: { id: cursor },
        select: { parentId: true },
      });
      if (!node) {
        throw new AppException(
          'Parent category not found',
          HttpStatus.NOT_FOUND,
          CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_NOT_FOUND,
        );
      }
      cursor = node.parentId;
    }
  }

  async listProducts(actor: AuthenticatedActor, query: AdminProductQueryDto) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.READ);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where = {
      ...(query.productStatus ? { productStatus: query.productStatus } : {}),
      ...(query.publicationStatus ? { publicationStatus: query.publicationStatus } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search.trim(), mode: 'insensitive' as const } },
              { slug: { contains: query.search.trim(), mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          variants: { orderBy: { createdAt: 'asc' } },
          images: { orderBy: [{ isPrimary: 'desc' }, { displayOrder: 'asc' }], take: 3 },
          claims: true,
          certificates: true,
        },
        orderBy: { updatedAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.product.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async getProductById(actor: AuthenticatedActor, productId: string) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.READ);
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        category: true,
        variants: {
          include: { priceHistory: { orderBy: { createdAt: 'desc' }, take: 10 } },
          orderBy: { createdAt: 'asc' },
        },
        images: { orderBy: [{ isPrimary: 'desc' }, { displayOrder: 'asc' }] },
        claims: { include: { certificate: true } },
        certificates: true,
        changeRequests: { orderBy: { submittedAt: 'desc' }, take: 10 },
      },
    });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }
    return product;
  }

  async createProduct(actor: AuthenticatedActor, dto: CreateProductDto) {
    const staff = this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);

    const category = await this.prisma.category.findUnique({ where: { id: dto.categoryId } });
    if (!category) {
      throw new AppException(
        'Category not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_NOT_FOUND,
      );
    }

    const existingSlug = await this.prisma.product.findUnique({ where: { slug: dto.slug } });
    if (existingSlug) {
      throw new AppException(
        'A product with this slug already exists',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_SLUG_EXISTS,
      );
    }

    return this.prisma.product.create({
      data: {
        categoryId: dto.categoryId,
        name: dto.name.trim(),
        slug: dto.slug.trim().toLowerCase(),
        shortDescription: dto.shortDescription.trim(),
        description: dto.description.trim(),
        ingredients: dto.ingredients?.trim() || null,
        origin: dto.origin?.trim() || null,
        storageInstructions: dto.storageInstructions?.trim() || null,
        usageInstructions: dto.usageInstructions?.trim() || null,
        nutritionInfo: dto.nutritionInfo as Prisma.InputJsonValue | undefined,
        specifications: dto.specifications as Prisma.InputJsonValue | undefined,
        attributes: dto.attributes as Prisma.InputJsonValue | undefined,
        seoTitle: dto.seoTitle?.trim() || null,
        seoDescription: dto.seoDescription?.trim() || null,
        isFeatured: dto.isFeatured ?? false,
        productStatus: ProductStatus.DRAFT,
        publicationStatus: PublicationStatus.UNPUBLISHED,
        createdByUserId: staff.userId,
        updatedByUserId: staff.userId,
      },
    });
  }

  async updateProduct(actor: AuthenticatedActor, productId: string, dto: UpdateProductDto) {
    const staff = this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const existing = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!existing) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    if (dto.slug && dto.slug !== existing.slug) {
      const conflict = await this.prisma.product.findUnique({ where: { slug: dto.slug } });
      if (conflict) {
        throw new AppException(
          'A product with this slug already exists',
          HttpStatus.CONFLICT,
          CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_SLUG_EXISTS,
        );
      }
    }

    if (dto.categoryId) {
      const cat = await this.prisma.category.findUnique({ where: { id: dto.categoryId } });
      if (!cat) {
        throw new AppException(
          'Category not found',
          HttpStatus.NOT_FOUND,
          CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_NOT_FOUND,
        );
      }
    }

    return this.prisma.product.update({
      where: { id: productId },
      data: {
        ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.slug !== undefined ? { slug: dto.slug.trim().toLowerCase() } : {}),
        ...(dto.shortDescription !== undefined
          ? { shortDescription: dto.shortDescription.trim() }
          : {}),
        ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
        ...(dto.ingredients !== undefined ? { ingredients: dto.ingredients.trim() || null } : {}),
        ...(dto.origin !== undefined ? { origin: dto.origin.trim() || null } : {}),
        ...(dto.storageInstructions !== undefined
          ? { storageInstructions: dto.storageInstructions.trim() || null }
          : {}),
        ...(dto.usageInstructions !== undefined
          ? { usageInstructions: dto.usageInstructions.trim() || null }
          : {}),
        ...(dto.nutritionInfo !== undefined
          ? { nutritionInfo: dto.nutritionInfo as Prisma.InputJsonValue }
          : {}),
        ...(dto.specifications !== undefined
          ? { specifications: dto.specifications as Prisma.InputJsonValue }
          : {}),
        ...(dto.attributes !== undefined
          ? { attributes: dto.attributes as Prisma.InputJsonValue }
          : {}),
        ...(dto.seoTitle !== undefined ? { seoTitle: dto.seoTitle.trim() || null } : {}),
        ...(dto.seoDescription !== undefined
          ? { seoDescription: dto.seoDescription.trim() || null }
          : {}),
        ...(dto.isFeatured !== undefined ? { isFeatured: dto.isFeatured } : {}),
        ...(dto.productStatus !== undefined ? { productStatus: dto.productStatus } : {}),
        updatedByUserId: staff.userId,
      },
    });
  }

  async submitProductForApproval(actor: AuthenticatedActor, productId: string) {
    const staff = this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }
    if (product.productStatus === ProductStatus.ARCHIVED) {
      throw new AppException(
        'Archived products cannot be submitted for approval',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_INVALID_STATE_TRANSITION,
      );
    }

    return this.prisma.product.update({
      where: { id: productId },
      data: {
        publicationStatus: PublicationStatus.PENDING_APPROVAL,
        updatedByUserId: staff.userId,
      },
    });
  }

  async approveProduct(actor: AuthenticatedActor, productId: string) {
    const staff = this.accessPolicy.assertStaffPermission(
      actor,
      CATALOGUE_PERMISSIONS.APPROVE,
      true,
    );
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }
    if (product.publicationStatus !== PublicationStatus.PENDING_APPROVAL) {
      throw new AppException(
        'Product must be pending approval before it can be approved',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_INVALID_STATE_TRANSITION,
      );
    }

    return this.prisma.product.update({
      where: { id: productId },
      data: {
        productStatus: ProductStatus.ACTIVE,
        approvedByUserId: staff.userId,
        approvedAt: new Date(),
        updatedByUserId: staff.userId,
      },
    });
  }

  async rejectProduct(actor: AuthenticatedActor, productId: string, dto: RejectProductDto) {
    const staff = this.accessPolicy.assertStaffPermission(
      actor,
      CATALOGUE_PERMISSIONS.APPROVE,
      true,
    );
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    return this.prisma.product.update({
      where: { id: productId },
      data: {
        publicationStatus: PublicationStatus.REJECTED,
        attributes: {
          ...((product.attributes as Record<string, unknown> | null) ?? {}),
          lastRejectionReason: dto.reason.trim(),
        },
        updatedByUserId: staff.userId,
      },
    });
  }

  async publishProduct(actor: AuthenticatedActor, productId: string) {
    const staff = this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.PUBLISH);
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: {
        variants: { where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED } },
        claims: { include: { certificate: true } },
      },
    });

    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }
    if (product.productStatus === ProductStatus.ARCHIVED) {
      throw new AppException(
        'Archived products cannot be published',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_INVALID_STATE_TRANSITION,
      );
    }
    if (product.variants.length === 0) {
      throw new AppException(
        'At least one active approved variant is required before publishing',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_PUBLISH_REQUIREMENTS_NOT_MET,
      );
    }

    const now = new Date();
    const invalidOrganicClaim = product.claims.find(
      (claim) =>
        claim.claimType === ProductClaimType.CERTIFIED_ORGANIC &&
        (claim.verificationStatus !== VerificationStatus.VERIFIED ||
          !claim.certificate ||
          claim.certificate.verificationStatus !== VerificationStatus.VERIFIED ||
          (claim.certificate.validUntil !== null && claim.certificate.validUntil < now)),
    );
    if (invalidOrganicClaim) {
      throw new AppException(
        'Certified organic claims require a valid, verified, non-expired certificate before publishing',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_CLAIM_VERIFICATION_REQUIRED,
      );
    }

    return this.prisma.product.update({
      where: { id: productId },
      data: {
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        publishedAt: now,
        updatedByUserId: staff.userId,
      },
    });
  }

  async archiveProduct(actor: AuthenticatedActor, productId: string) {
    const staff = this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    return this.prisma.product.update({
      where: { id: productId },
      data: {
        productStatus: ProductStatus.ARCHIVED,
        publicationStatus: PublicationStatus.UNPUBLISHED,
        archivedAt: new Date(),
        updatedByUserId: staff.userId,
      },
    });
  }

  async createVariant(actor: AuthenticatedActor, productId: string, dto: CreateVariantDto) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    const existingSku = await this.prisma.productVariant.findUnique({ where: { sku: dto.sku } });
    if (existingSku) {
      throw new AppException(
        'A variant with this SKU already exists',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_SKU_EXISTS,
      );
    }

    return this.prisma.productVariant.create({
      data: {
        productId,
        sku: dto.sku.trim().toUpperCase(),
        variantName: dto.variantName.trim(),
        packageQuantity: dto.packageQuantity,
        packageUnit: dto.packageUnit,
        sellingPricePaise: dto.sellingPricePaise,
        compareAtPricePaise: dto.compareAtPricePaise ?? null,
        weightGrams: dto.weightGrams ?? null,
        lengthMm: dto.lengthMm ?? null,
        widthMm: dto.widthMm ?? null,
        heightMm: dto.heightMm ?? null,
        minOrderQuantity: dto.minOrderQuantity ?? 1,
        maxOrderQuantity: dto.maxOrderQuantity ?? null,
        approvalStatus: ApprovalStatus.APPROVED,
        isActive: dto.isActive ?? true,
      },
    });
  }

  async updateVariant(actor: AuthenticatedActor, variantId: string, dto: UpdateVariantDto) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const existing = await this.prisma.productVariant.findUnique({ where: { id: variantId } });
    if (!existing) {
      throw new AppException(
        'Variant not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_VARIANT_NOT_FOUND,
      );
    }

    return this.prisma.productVariant.update({
      where: { id: variantId },
      data: {
        ...(dto.variantName !== undefined ? { variantName: dto.variantName.trim() } : {}),
        ...(dto.packageQuantity !== undefined ? { packageQuantity: dto.packageQuantity } : {}),
        ...(dto.packageUnit !== undefined ? { packageUnit: dto.packageUnit } : {}),
        ...(dto.weightGrams !== undefined ? { weightGrams: dto.weightGrams } : {}),
        ...(dto.minOrderQuantity !== undefined ? { minOrderQuantity: dto.minOrderQuantity } : {}),
        ...(dto.maxOrderQuantity !== undefined ? { maxOrderQuantity: dto.maxOrderQuantity } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
  }

  async proposePriceChange(
    actor: AuthenticatedActor,
    variantId: string,
    dto: ProposePriceChangeDto,
  ) {
    const staff = this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const variant = await this.prisma.productVariant.findUnique({ where: { id: variantId } });
    if (!variant) {
      throw new AppException(
        'Variant not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_VARIANT_NOT_FOUND,
      );
    }

    return this.prisma.productPriceHistory.create({
      data: {
        productVariantId: variantId,
        previousPricePaise: variant.sellingPricePaise,
        proposedPricePaise: dto.proposedPricePaise,
        changedByUserId: staff.userId,
        changeReason: dto.changeReason.trim(),
        approvalStatus: ApprovalStatus.PENDING,
      },
    });
  }

  async approvePriceProposal(
    actor: AuthenticatedActor,
    proposalId: string,
    dto: DecidePriceProposalDto,
  ) {
    const staff = this.accessPolicy.assertStaffPermission(
      actor,
      CATALOGUE_PERMISSIONS.PRICING_APPROVE,
      true,
    );

    return this.prisma.$transaction(async (tx) => {
      const proposal = await tx.productPriceHistory.findUnique({ where: { id: proposalId } });
      if (!proposal) {
        throw new AppException(
          'Price proposal not found',
          HttpStatus.NOT_FOUND,
          CATALOGUE_ERROR_CODES.CATALOGUE_PRICE_PROPOSAL_NOT_FOUND,
        );
      }
      if (proposal.approvalStatus !== ApprovalStatus.PENDING) {
        throw new AppException(
          'This price proposal has already been decided',
          HttpStatus.CONFLICT,
          CATALOGUE_ERROR_CODES.CATALOGUE_PRICE_PROPOSAL_ALREADY_DECIDED,
        );
      }

      const now = new Date();
      await tx.productVariant.update({
        where: { id: proposal.productVariantId },
        data: { sellingPricePaise: proposal.proposedPricePaise },
      });

      return tx.productPriceHistory.update({
        where: { id: proposalId },
        data: {
          approvalStatus: ApprovalStatus.APPROVED,
          approvedPricePaise: proposal.proposedPricePaise,
          approvedByUserId: staff.userId,
          effectiveAt: now,
          ...(dto.reason ? { changeReason: `${proposal.changeReason} | Approved: ${dto.reason}` } : {}),
        },
      });
    });
  }

  async rejectPriceProposal(
    actor: AuthenticatedActor,
    proposalId: string,
    dto: DecidePriceProposalDto,
  ) {
    const staff = this.accessPolicy.assertStaffPermission(
      actor,
      CATALOGUE_PERMISSIONS.PRICING_APPROVE,
      true,
    );
    const proposal = await this.prisma.productPriceHistory.findUnique({ where: { id: proposalId } });
    if (!proposal) {
      throw new AppException(
        'Price proposal not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRICE_PROPOSAL_NOT_FOUND,
      );
    }
    if (proposal.approvalStatus !== ApprovalStatus.PENDING) {
      throw new AppException(
        'This price proposal has already been decided',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRICE_PROPOSAL_ALREADY_DECIDED,
      );
    }

    return this.prisma.productPriceHistory.update({
      where: { id: proposalId },
      data: {
        approvalStatus: ApprovalStatus.REJECTED,
        approvedByUserId: staff.userId,
        ...(dto.reason ? { changeReason: `${proposal.changeReason} | Rejected: ${dto.reason}` } : {}),
      },
    });
  }

  async uploadProductImage(
    actor: AuthenticatedActor,
    productId: string,
    dto: UploadProductImageDto,
  ) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    if (!ALLOWED_IMAGE_MIME_TYPES.has(dto.mimeType)) {
      throw new AppException(
        'Only JPEG, PNG, and WebP images are permitted',
        HttpStatus.BAD_REQUEST,
        CATALOGUE_ERROR_CODES.CATALOGUE_IMAGE_INVALID,
      );
    }

    const buffer = Buffer.from(dto.contentBase64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      throw new AppException(
        'Image size must be between 1 byte and 5 MB',
        HttpStatus.BAD_REQUEST,
        CATALOGUE_ERROR_CODES.CATALOGUE_IMAGE_INVALID,
      );
    }

    const sha256 = createHash('sha256').update(buffer).digest('hex');
    const ext = dto.mimeType === 'image/png' ? 'png' : dto.mimeType === 'image/webp' ? 'webp' : 'jpg';
    const objectKey = `catalogue/${productId}/${randomUUID()}.${ext}`;
    const bucketName = this.objectStorage.getDefaultSupportBucket();

    await this.objectStorage.putPrivateBinaryObject({
      bucketName,
      objectKey,
      buffer,
      contentType: dto.mimeType,
      sha256Checksum: sha256,
      errorCode: CATALOGUE_ERROR_CODES.CATALOGUE_IMAGE_INVALID,
    });

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.productImage.updateMany({
          where: { productId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      return tx.productImage.create({
        data: {
          productId,
          storageKey: objectKey,
          bucketName,
          originalFilename: dto.originalFilename.trim(),
          mimeType: dto.mimeType,
          fileSizeBytes: buffer.length,
          sha256Checksum: sha256,
          altText: dto.altText.trim(),
          imageType: dto.imageType ?? ProductImageType.GALLERY,
          displayOrder: dto.displayOrder ?? 0,
          isPrimary: dto.isPrimary ?? false,
        },
      });
    });
  }

  async deleteProductImage(actor: AuthenticatedActor, imageId: string) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const existing = await this.prisma.productImage.findUnique({ where: { id: imageId } });
    if (!existing) {
      throw new AppException(
        'Product image not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_IMAGE_NOT_FOUND,
      );
    }
    await this.prisma.productImage.delete({ where: { id: imageId } });
    return { deleted: true, id: imageId };
  }

  async addCertificate(
    actor: AuthenticatedActor,
    productId: string,
    dto: CreateProductCertificateDto,
  ) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    return this.prisma.productCertificate.create({
      data: {
        productId,
        certificateReference: dto.certificateReference.trim(),
        issuingAuthority: dto.issuingAuthority.trim(),
        validFrom: new Date(dto.validFrom),
        validUntil: dto.validUntil ? new Date(dto.validUntil) : null,
        documentStorageKey: dto.documentStorageKey.trim(),
        verificationStatus: VerificationStatus.PENDING,
      },
    });
  }

  async addClaim(actor: AuthenticatedActor, productId: string, dto: CreateProductClaimDto) {
    this.accessPolicy.assertStaffPermission(actor, CATALOGUE_PERMISSIONS.MANAGE);
    const product = await this.prisma.product.findUnique({ where: { id: productId } });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    if (dto.certificateId) {
      const cert = await this.prisma.productCertificate.findFirst({
        where: { id: dto.certificateId, productId },
      });
      if (!cert) {
        throw new AppException(
          'Referenced certificate not found for this product',
          HttpStatus.NOT_FOUND,
          CATALOGUE_ERROR_CODES.CATALOGUE_CERTIFICATE_NOT_FOUND,
        );
      }
    }

    return this.prisma.productClaim.create({
      data: {
        productId,
        claimType: dto.claimType,
        description: dto.description.trim(),
        certificateId: dto.certificateId ?? null,
        supportingDocumentKey: dto.supportingDocumentKey?.trim() || null,
        verificationStatus: VerificationStatus.PENDING,
      },
    });
  }

  async verifyCertificate(actor: AuthenticatedActor, certificateId: string) {
    const staff = this.accessPolicy.assertStaffPermission(
      actor,
      CATALOGUE_PERMISSIONS.APPROVE,
      true,
    );
    const cert = await this.prisma.productCertificate.findUnique({ where: { id: certificateId } });
    if (!cert) {
      throw new AppException(
        'Certificate not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_CERTIFICATE_NOT_FOUND,
      );
    }
    return this.prisma.productCertificate.update({
      where: { id: certificateId },
      data: {
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedByUserId: staff.userId,
        verifiedAt: new Date(),
      },
    });
  }

  async verifyClaim(actor: AuthenticatedActor, claimId: string) {
    const staff = this.accessPolicy.assertStaffPermission(
      actor,
      CATALOGUE_PERMISSIONS.APPROVE,
      true,
    );
    const claim = await this.prisma.productClaim.findUnique({
      where: { id: claimId },
      include: { certificate: true },
    });
    if (!claim) {
      throw new AppException(
        'Claim not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_CLAIM_VERIFICATION_REQUIRED,
      );
    }
    if (
      claim.claimType === ProductClaimType.CERTIFIED_ORGANIC &&
      (!claim.certificate ||
        claim.certificate.verificationStatus !== VerificationStatus.VERIFIED ||
        (claim.certificate.validUntil && claim.certificate.validUntil < new Date()))
    ) {
      throw new AppException(
        'Certified organic claims require a verified, non-expired certificate',
        HttpStatus.CONFLICT,
        CATALOGUE_ERROR_CODES.CATALOGUE_CLAIM_VERIFICATION_REQUIRED,
      );
    }

    return this.prisma.productClaim.update({
      where: { id: claimId },
      data: {
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedByUserId: staff.userId,
        verifiedAt: new Date(),
      },
    });
  }
}
