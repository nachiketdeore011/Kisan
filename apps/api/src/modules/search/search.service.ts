import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  ApprovalStatus,
  ProductStatus,
  PublicationStatus,
  VerificationStatus,
} from '../../generated/prisma/client';
import { InventoryStockService } from '../inventory/inventory-stock.service';
import type {
  RecordSearchEventDto,
  SearchProductsQueryDto,
  SearchSuggestionsQueryDto,
} from './dto/search.dto';

export function normalizeSearchQuery(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 160);
}

@Injectable()
export class SearchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventoryStock: InventoryStockService,
  ) {}

  async searchProducts(query: SearchProductsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const rawQ = query.q?.trim() ?? '';
    const normQ = normalizeSearchQuery(rawQ);
    const tokens = normQ.split(' ').filter((t) => t.length >= 2);

    const where = {
      productStatus: ProductStatus.ACTIVE,
      publicationStatus: PublicationStatus.PUBLISHED,
      category: {
        isActive: true,
        isVisible: true,
        ...(query.category ? { slug: query.category.trim().toLowerCase() } : {}),
      },
      ...(tokens.length > 0
        ? {
            AND: tokens.map((token) => ({
              OR: [
                { name: { contains: token, mode: 'insensitive' as const } },
                { shortDescription: { contains: token, mode: 'insensitive' as const } },
                { description: { contains: token, mode: 'insensitive' as const } },
                { category: { name: { contains: token, mode: 'insensitive' as const } } },
                {
                  variants: {
                    some: {
                      isActive: true,
                      approvalStatus: ApprovalStatus.APPROVED,
                      OR: [
                        { sku: { contains: token, mode: 'insensitive' as const } },
                        { variantName: { contains: token, mode: 'insensitive' as const } },
                      ],
                    },
                  },
                },
              ],
            })),
          }
        : {}),
    };

    const products = await this.prisma.product.findMany({
      where,
      include: {
        category: { select: { id: true, name: true, slug: true } },
        images: { orderBy: [{ isPrimary: 'desc' }, { displayOrder: 'asc' }], take: 2 },
        variants: {
          where: { isActive: true, approvalStatus: ApprovalStatus.APPROVED },
          orderBy: { sellingPricePaise: 'asc' },
        },
        claims: {
          where: { verificationStatus: VerificationStatus.VERIFIED },
          include: { certificate: { select: { validUntil: true } } },
        },
      },
      orderBy: query.sort === 'name_asc' ? { name: 'asc' } : { publishedAt: 'desc' },
      take: 250,
    });

    const variantIds = products.flatMap((p) => p.variants.map((v) => v.id));
    const stockMap = await this.inventoryStock.getAvailableQuantityByVariants(variantIds);
    const now = new Date();

    const mapped = products
      .map((product) => {
        const variants = product.variants.map((v) => {
          const availableQuantity = stockMap.get(v.id) ?? 0;
          const sizeLabel = `${v.packageQuantity}${v.packageUnit}`;
          return {
            id: v.id,
            sku: v.sku,
            variantName: v.variantName,
            packageQuantity: v.packageQuantity,
            packageUnit: v.packageUnit,
            packageSize: sizeLabel,
            sellingPricePaise: v.sellingPricePaise,
            compareAtPricePaise: v.compareAtPricePaise,
            availableQuantity,
            inStock: availableQuantity > 0,
          };
        });

        const matchingVariants = variants.filter((v) => {
          if (query.minPrice !== undefined && v.sellingPricePaise < query.minPrice) return false;
          if (query.maxPrice !== undefined && v.sellingPricePaise > query.maxPrice) return false;
          if (
            query.variant &&
            !v.variantName.toLowerCase().includes(query.variant.trim().toLowerCase())
          ) {
            return false;
          }
          if (
            query.packageSize &&
            v.packageSize.toLowerCase() !== query.packageSize.trim().toLowerCase()
          ) {
            return false;
          }
          return true;
        });

        if (matchingVariants.length === 0) {
          return null;
        }

        const inStock = matchingVariants.some((v) => v.inStock);
        if (query.availability === 'in_stock' && !inStock) {
          return null;
        }

        const minPricePaise = Math.min(...matchingVariants.map((v) => v.sellingPricePaise));
        const relevanceScore = this.scoreProduct(product.name, product.shortDescription, normQ);

        return {
          id: product.id,
          name: product.name,
          slug: product.slug,
          shortDescription: product.shortDescription,
          category: product.category,
          primaryImage: product.images[0]
            ? { storageKey: product.images[0].storageKey, altText: product.images[0].altText }
            : null,
          verifiedClaims: product.claims
            .filter((c) => !(c.certificate?.validUntil && c.certificate.validUntil < now))
            .map((c) => ({ claimType: c.claimType, description: c.description })),
          variants: matchingVariants,
          minPricePaise,
          inStock,
          publishedAt: product.publishedAt,
          _score: relevanceScore,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    switch (query.sort) {
      case 'price_asc':
        mapped.sort((a, b) => a.minPricePaise - b.minPricePaise);
        break;
      case 'price_desc':
        mapped.sort((a, b) => b.minPricePaise - a.minPricePaise);
        break;
      case 'name_asc':
        mapped.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'newest':
        mapped.sort(
          (a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0),
        );
        break;
      default:
        mapped.sort((a, b) => b._score - a._score || a.name.localeCompare(b.name));
        break;
    }

    const total = mapped.length;
    const start = (page - 1) * limit;
    const items = mapped.slice(start, start + limit).map(({ _score: _, ...rest }) => rest);

    return {
      query: normQ,
      total,
      page,
      limit,
      items,
    };
  }

  private scoreProduct(name: string, shortDesc: string, normQ: string): number {
    if (!normQ) return 0;
    const lowerName = name.toLowerCase();
    if (lowerName === normQ) return 100;
    if (lowerName.startsWith(normQ)) return 80;
    if (lowerName.includes(normQ)) return 60;
    if (shortDesc.toLowerCase().includes(normQ)) return 30;
    return 10;
  }

  async getSuggestions(query: SearchSuggestionsQueryDto) {
    const normQ = normalizeSearchQuery(query.q ?? '');
    const [categories, products, popularRows] = await Promise.all([
      this.prisma.category.findMany({
        where: {
          isActive: true,
          isVisible: true,
          ...(normQ ? { name: { contains: normQ, mode: 'insensitive' } } : {}),
        },
        select: { id: true, name: true, slug: true },
        orderBy: { displayOrder: 'asc' },
        take: 5,
      }),
      normQ.length >= 2
        ? this.prisma.product.findMany({
            where: {
              productStatus: ProductStatus.ACTIVE,
              publicationStatus: PublicationStatus.PUBLISHED,
              OR: [
                { name: { contains: normQ, mode: 'insensitive' } },
                { shortDescription: { contains: normQ, mode: 'insensitive' } },
              ],
            },
            select: { id: true, name: true, slug: true, category: { select: { name: true } } },
            take: 6,
          })
        : Promise.resolve([]),
      this.prisma.searchEvent.groupBy({
        by: ['normalizedQuery'],
        where: {
          eventType: 'QUERY',
          resultCount: { gt: 0 },
          ...(normQ ? { normalizedQuery: { startsWith: normQ } } : {}),
        },
        _count: { normalizedQuery: true },
        orderBy: { _count: { normalizedQuery: 'desc' } },
        take: 5,
      }),
    ]);

    return {
      query: normQ,
      categories,
      products,
      popularQueries: popularRows.map((r) => ({
        query: r.normalizedQuery,
        count: r._count.normalizedQuery,
      })),
    };
  }

  async getFilters() {
    const [categories, variantRows] = await Promise.all([
      this.prisma.category.findMany({
        where: { isActive: true, isVisible: true },
        select: { id: true, name: true, slug: true },
        orderBy: { displayOrder: 'asc' },
      }),
      this.prisma.productVariant.findMany({
        where: {
          isActive: true,
          approvalStatus: ApprovalStatus.APPROVED,
          product: {
            productStatus: ProductStatus.ACTIVE,
            publicationStatus: PublicationStatus.PUBLISHED,
          },
        },
        select: {
          packageQuantity: true,
          packageUnit: true,
          sellingPricePaise: true,
        },
      }),
    ]);

    const packageSizes = Array.from(
      new Set(variantRows.map((v) => `${v.packageQuantity}${v.packageUnit}`)),
    ).sort();

    const prices = variantRows.map((v) => v.sellingPricePaise);
    return {
      categories,
      packageSizes,
      priceRangePaise: {
        min: prices.length > 0 ? Math.min(...prices) : 0,
        max: prices.length > 0 ? Math.max(...prices) : 0,
      },
      sortOptions: ['relevance', 'price_asc', 'price_desc', 'newest', 'name_asc'],
    };
  }

  async recordSearchEvent(dto: RecordSearchEventDto) {
    const normalized = normalizeSearchQuery(dto.query);
    if (normalized.length < 2) {
      return { recorded: false };
    }
    await this.prisma.searchEvent.create({
      data: {
        eventType: dto.eventType,
        normalizedQuery: normalized,
        resultCount: dto.resultCount ?? 0,
        clickedProductId: dto.clickedProductId ?? null,
        categoryFilter: dto.categoryFilter?.trim().toLowerCase() || null,
      },
    });
    return { recorded: true };
  }
}
