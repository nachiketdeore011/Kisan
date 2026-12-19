import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  ProductStatus,
  PublicationStatus,
  VerificationStatus,
} from '../../generated/prisma/client';
import { CATALOGUE_ERROR_CODES } from './catalogue-errors';
import type { CatalogueProductQueryDto } from './dto/catalogue.dto';

export interface StockSummaryRow {
  product_variant_id: string;
  available_quantity: bigint | number;
}

@Injectable()
export class CatalogueService {
  constructor(private readonly prisma: PrismaService) {}

  async getAvailableStockByVariantIds(variantIds: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (variantIds.length === 0) {
      return result;
    }

    const rows = await this.prisma.$queryRaw<StockSummaryRow[]>`
      SELECT
        ib.product_variant_id,
        COALESCE(SUM(GREATEST(ib.on_hand_quantity - ib.reserved_quantity, 0)), 0)::bigint AS available_quantity
      FROM inventory_balances ib
      INNER JOIN inventory_batches b ON b.id = ib.inventory_batch_id
      WHERE ib.product_variant_id = ANY(${variantIds}::uuid[])
        AND b.batch_status = 'RELEASED'
        AND b.inspection_status IN ('PASSED', 'PARTIALLY_PASSED')
        AND (b.expiry_date IS NULL OR b.expiry_date >= CURRENT_DATE)
      GROUP BY ib.product_variant_id
    `;

    for (const row of rows) {
      result.set(row.product_variant_id, Number(row.available_quantity));
    }
    return result;
  }

  async listPublicCategories() {
    const categories = await this.prisma.category.findMany({
      where: { isActive: true, isVisible: true },
      orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        parentId: true,
        imageStorageKey: true,
        displayOrder: true,
        seoTitle: true,
        seoDescription: true,
        _count: {
          select: {
            products: {
              where: {
                productStatus: ProductStatus.ACTIVE,
                publicationStatus: PublicationStatus.PUBLISHED,
              },
            },
          },
        },
      },
    });

    return categories.map((c) => ({
      ...c,
      productCount: c._count.products,
      _count: undefined,
    }));
  }

  async getPublicCategoryBySlug(slug: string) {
    const category = await this.prisma.category.findFirst({
      where: { slug, isActive: true, isVisible: true },
      include: {
        children: {
          where: { isActive: true, isVisible: true },
          orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }],
          select: { id: true, name: true, slug: true, description: true, displayOrder: true },
        },
      },
    });
    if (!category) {
      throw new AppException(
        'Category not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_CATEGORY_NOT_FOUND,
      );
    }
    return category;
  }

  async listPublicProducts(query: CatalogueProductQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    let categoryFilter: string | undefined;
    if (query.category) {
      const cat = await this.prisma.category.findFirst({
        where: {
          OR: [
            { slug: query.category.trim().toLowerCase() },
            ...(query.category.match(/^[0-9a-f-]{36}$/i) ? [{ id: query.category }] : []),
          ],
          isActive: true,
          isVisible: true,
        },
        select: { id: true },
      });
      if (!cat) {
        return { items: [], total: 0, page, limit };
      }
      categoryFilter = cat.id;
    }

    const where = {
      productStatus: ProductStatus.ACTIVE,
      publicationStatus: PublicationStatus.PUBLISHED,
      category: { isActive: true, isVisible: true },
      ...(categoryFilter ? { categoryId: categoryFilter } : {}),
      ...(query.featured !== undefined ? { isFeatured: query.featured } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search.trim(), mode: 'insensitive' as const } },
              { shortDescription: { contains: query.search.trim(), mode: 'insensitive' as const } },
              { description: { contains: query.search.trim(), mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [products, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        include: {
          category: { select: { id: true, name: true, slug: true } },
          images: { orderBy: [{ isPrimary: 'desc' }, { displayOrder: 'asc' }], take: 3 },
          variants: {
            where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
            orderBy: { sellingPricePaise: 'asc' },
          },
          claims: {
            where: { verificationStatus: VerificationStatus.VERIFIED },
            include: { certificate: { select: { validUntil: true, verificationStatus: true } } },
          },
        },
        orderBy:
          query.sort === 'name_asc'
            ? { name: 'asc' }
            : { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.product.count({ where }),
    ]);

    const variantIds = products.flatMap((p) => p.variants.map((v) => v.id));
    const stockMap = await this.getAvailableStockByVariantIds(variantIds);
    const today = new Date();

    let items = products.map((product) => {
      const variants = product.variants.map((v) => {
        const availableQuantity = stockMap.get(v.id) ?? 0;
        return {
          id: v.id,
          sku: v.sku,
          variantName: v.variantName,
          packageQuantity: v.packageQuantity,
          packageUnit: v.packageUnit,
          sellingPricePaise: v.sellingPricePaise,
          compareAtPricePaise: v.compareAtPricePaise,
          currency: v.currency,
          weightGrams: v.weightGrams,
          minOrderQuantity: v.minOrderQuantity,
          maxOrderQuantity: v.maxOrderQuantity,
          availableQuantity,
          inStock: availableQuantity > 0,
        };
      });

      const activeVerifiedClaims = product.claims
        .filter((claim) => {
          if (claim.certificate?.validUntil && claim.certificate.validUntil < today) {
            return false;
          }
          return true;
        })
        .map((c) => ({ id: c.id, claimType: c.claimType, description: c.description }));

      const minPricePaise = variants.length
        ? Math.min(...variants.map((v) => v.sellingPricePaise))
        : null;
      const inStock = variants.some((v) => v.inStock);

      return {
        id: product.id,
        name: product.name,
        slug: product.slug,
        shortDescription: product.shortDescription,
        category: product.category,
        isFeatured: product.isFeatured,
        images: product.images.map((img) => ({
          id: img.id,
          storageKey: img.storageKey,
          altText: img.altText,
          imageType: img.imageType,
          isPrimary: img.isPrimary,
        })),
        verifiedClaims: activeVerifiedClaims,
        variants,
        minPricePaise,
        inStock,
      };
    });

    if (query.inStockOnly) {
      items = items.filter((item) => item.inStock);
    }

    if (query.sort === 'price_asc') {
      items.sort((a, b) => (a.minPricePaise ?? Number.MAX_SAFE_INTEGER) - (b.minPricePaise ?? Number.MAX_SAFE_INTEGER));
    } else if (query.sort === 'price_desc') {
      items.sort((a, b) => (b.minPricePaise ?? 0) - (a.minPricePaise ?? 0));
    }

    return { items, total, page, limit };
  }

  async getPublicProductBySlug(slug: string) {
    const product = await this.prisma.product.findFirst({
      where: {
        slug: slug.trim().toLowerCase(),
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        category: { isActive: true, isVisible: true },
      },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        images: { orderBy: [{ isPrimary: 'desc' }, { displayOrder: 'asc' }] },
        variants: {
          where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
          orderBy: { sellingPricePaise: 'asc' },
        },
        claims: {
          where: { verificationStatus: VerificationStatus.VERIFIED },
          include: {
            certificate: {
              select: {
                id: true,
                certificateReference: true,
                issuingAuthority: true,
                validFrom: true,
                validUntil: true,
                verificationStatus: true,
              },
            },
          },
        },
      },
    });

    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    const stockMap = await this.getAvailableStockByVariantIds(product.variants.map((v) => v.id));
    const today = new Date();

    return {
      id: product.id,
      name: product.name,
      slug: product.slug,
      shortDescription: product.shortDescription,
      description: product.description,
      ingredients: product.ingredients,
      origin: product.origin,
      storageInstructions: product.storageInstructions,
      usageInstructions: product.usageInstructions,
      nutritionInfo: product.nutritionInfo,
      specifications: product.specifications,
      attributes: product.attributes,
      seoTitle: product.seoTitle,
      seoDescription: product.seoDescription,
      isFeatured: product.isFeatured,
      category: product.category,
      images: product.images.map((img) => ({
        id: img.id,
        storageKey: img.storageKey,
        altText: img.altText,
        imageType: img.imageType,
        displayOrder: img.displayOrder,
        isPrimary: img.isPrimary,
      })),
      verifiedClaims: product.claims
        .filter((c) => !(c.certificate?.validUntil && c.certificate.validUntil < today))
        .map((c) => ({
          id: c.id,
          claimType: c.claimType,
          description: c.description,
          certificate: c.certificate
            ? {
                issuingAuthority: c.certificate.issuingAuthority,
                certificateReference: c.certificate.certificateReference,
                validFrom: c.certificate.validFrom,
                validUntil: c.certificate.validUntil,
              }
            : null,
        })),
      variants: product.variants.map((v) => {
        const availableQuantity = stockMap.get(v.id) ?? 0;
        return {
          id: v.id,
          sku: v.sku,
          variantName: v.variantName,
          packageQuantity: v.packageQuantity,
          packageUnit: v.packageUnit,
          sellingPricePaise: v.sellingPricePaise,
          compareAtPricePaise: v.compareAtPricePaise,
          currency: v.currency,
          weightGrams: v.weightGrams,
          lengthMm: v.lengthMm,
          widthMm: v.widthMm,
          heightMm: v.heightMm,
          minOrderQuantity: v.minOrderQuantity,
          maxOrderQuantity: v.maxOrderQuantity,
          availableQuantity,
          inStock: availableQuantity > 0,
        };
      }),
    };
  }

  async getPublicProductVariants(productId: string) {
    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
      },
      include: {
        variants: {
          where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
          orderBy: { sellingPricePaise: 'asc' },
        },
      },
    });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }
    const stockMap = await this.getAvailableStockByVariantIds(product.variants.map((v) => v.id));
    return product.variants.map((v) => {
      const availableQuantity = stockMap.get(v.id) ?? 0;
      return {
        ...v,
        availableQuantity,
        inStock: availableQuantity > 0,
      };
    });
  }

  async getRecommendations(productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, publicationStatus: PublicationStatus.PUBLISHED },
      select: { id: true, categoryId: true },
    });
    if (!product) {
      throw new AppException(
        'Product not found',
        HttpStatus.NOT_FOUND,
        CATALOGUE_ERROR_CODES.CATALOGUE_PRODUCT_NOT_FOUND,
      );
    }

    const candidates = await this.prisma.product.findMany({
      where: {
        id: { not: product.id },
        categoryId: product.categoryId,
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
      },
      include: {
        images: { orderBy: [{ isPrimary: 'desc' }, { displayOrder: 'asc' }], take: 1 },
        variants: {
          where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
          orderBy: { sellingPricePaise: 'asc' },
          take: 1,
        },
      },
      take: 6,
    });

    return candidates.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      shortDescription: p.shortDescription,
      primaryImage: p.images[0]
        ? { storageKey: p.images[0].storageKey, altText: p.images[0].altText }
        : null,
      startingPricePaise: p.variants[0]?.sellingPricePaise ?? null,
    }));
  }
}
