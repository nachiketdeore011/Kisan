import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AppException } from '../../common/exceptions/app.exception';
import { PrismaService } from '../../database/prisma.service';
import { ApprovalStatus, ProductStatus, PublicationStatus } from '../../generated/prisma/client';

export const SUPPORTED_LOCALES = [
  { code: 'en', name: 'English', nativeName: 'English', isDefault: true },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', isDefault: false },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', isDefault: false },
] as const;

@Injectable()
export class LocalizationService {
  constructor(private readonly prisma: PrismaService) {}

  private assertPermission(actor: AuthenticatedActor, permission: string) {
    if (actor.kind !== 'STAFF' || !actor.permissions.includes(permission)) {
      throw new AppException(
        `Missing required permission: ${permission}`,
        HttpStatus.FORBIDDEN,
        'LOCALIZATION_PERMISSION_DENIED',
      );
    }
  }

  async listLocales() {
    const rows = await this.prisma.localeConfig.findMany({ orderBy: { code: 'asc' } });
    if (rows.length === 0) {
      return SUPPORTED_LOCALES.map((l) => ({ ...l, isActive: true }));
    }
    return rows;
  }

  async getLocalizedProduct(productId: string, requestedLocale = 'en') {
    const locale = SUPPORTED_LOCALES.some((l) => l.code === requestedLocale)
      ? requestedLocale
      : 'en';
    const product = await this.prisma.product.findFirst({
      where: {
        id: productId,
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
      },
      include: {
        translations: {
          where: { locale, approvalStatus: ApprovalStatus.APPROVED },
          take: 1,
        },
      },
    });
    if (!product) {
      throw new AppException('Product not found', HttpStatus.NOT_FOUND, 'PRODUCT_NOT_FOUND');
    }
    const tr = product.translations[0];
    return {
      productId: product.id,
      requestedLocale: locale,
      resolvedLocale: tr ? locale : 'en',
      isFallback: !tr && locale !== 'en',
      name: tr?.name ?? product.name,
      shortDescription: tr?.shortDescription ?? product.shortDescription,
      description: tr?.description ?? product.description,
    };
  }

  async upsertProductTranslation(
    actor: AuthenticatedActor,
    productId: string,
    locale: string,
    body: { name: string; shortDescription: string; description: string; seoTitle?: string; seoDescription?: string },
  ) {
    this.assertPermission(actor, 'localization.manage');
    if (!SUPPORTED_LOCALES.some((l) => l.code === locale)) {
      throw new AppException('Unsupported locale code', HttpStatus.BAD_REQUEST, 'LOCALIZATION_INVALID_LOCALE');
    }
    return this.prisma.productTranslation.upsert({
      where: { productId_locale: { productId, locale } },
      update: {
        name: body.name.trim(),
        shortDescription: body.shortDescription.trim(),
        description: body.description.trim(),
        seoTitle: body.seoTitle?.trim() || null,
        seoDescription: body.seoDescription?.trim() || null,
        approvalStatus: ApprovalStatus.PENDING,
      },
      create: {
        productId,
        locale,
        name: body.name.trim(),
        shortDescription: body.shortDescription.trim(),
        description: body.description.trim(),
        seoTitle: body.seoTitle?.trim() || null,
        seoDescription: body.seoDescription?.trim() || null,
        approvalStatus: ApprovalStatus.PENDING,
      },
    });
  }

  async approveProductTranslation(actor: AuthenticatedActor, id: string) {
    this.assertPermission(actor, 'localization.approve');
    return this.prisma.productTranslation.update({
      where: { id },
      data: { approvalStatus: ApprovalStatus.APPROVED },
    });
  }

  async upsertCategoryTranslation(
    actor: AuthenticatedActor,
    categoryId: string,
    locale: string,
    body: { name: string; description?: string; seoTitle?: string; seoDescription?: string },
  ) {
    this.assertPermission(actor, 'localization.manage');
    if (!SUPPORTED_LOCALES.some((l) => l.code === locale)) {
      throw new AppException('Unsupported locale code', HttpStatus.BAD_REQUEST, 'LOCALIZATION_INVALID_LOCALE');
    }
    return this.prisma.categoryTranslation.upsert({
      where: { categoryId_locale: { categoryId, locale } },
      update: {
        name: body.name.trim(),
        description: body.description?.trim() || null,
        seoTitle: body.seoTitle?.trim() || null,
        seoDescription: body.seoDescription?.trim() || null,
        approvalStatus: ApprovalStatus.PENDING,
      },
      create: {
        categoryId,
        locale,
        name: body.name.trim(),
        description: body.description?.trim() || null,
        seoTitle: body.seoTitle?.trim() || null,
        seoDescription: body.seoDescription?.trim() || null,
        approvalStatus: ApprovalStatus.PENDING,
      },
    });
  }

  async approveCategoryTranslation(actor: AuthenticatedActor, id: string) {
    this.assertPermission(actor, 'localization.approve');
    return this.prisma.categoryTranslation.update({
      where: { id },
      data: { approvalStatus: ApprovalStatus.APPROVED },
    });
  }

  async updateLocaleConfig(
    actor: AuthenticatedActor,
    code: string,
    body: { isActive?: boolean; isDefault?: boolean },
  ) {
    this.assertPermission(actor, 'localization.approve');
    const meta = SUPPORTED_LOCALES.find((l) => l.code === code);
    if (!meta) {
      throw new AppException('Unsupported locale code', HttpStatus.BAD_REQUEST, 'LOCALIZATION_INVALID_LOCALE');
    }
    const existing = await this.prisma.localeConfig.findUnique({ where: { code } });
    if ((existing?.isDefault || (!existing && meta.isDefault)) && body.isActive === false) {
      throw new AppException(
        'Cannot deactivate the configured default language without appointing a replacement first',
        HttpStatus.CONFLICT,
        'LOCALIZATION_CANNOT_DISABLE_DEFAULT',
      );
    }
    return this.prisma.localeConfig.upsert({
      where: { code },
      update: {
        ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        ...(body.isDefault !== undefined ? { isDefault: body.isDefault } : {}),
      },
      create: {
        code: meta.code,
        name: meta.name,
        nativeName: meta.nativeName,
        isActive: body.isActive ?? true,
        isDefault: body.isDefault ?? meta.isDefault,
      },
    });
  }

  async getCoverageReport(actor: AuthenticatedActor) {
    this.assertPermission(actor, 'localization.read');
    const [totalProducts, productTrs] = await Promise.all([
      this.prisma.product.count({ where: { productStatus: ProductStatus.ACTIVE } }),
      this.prisma.productTranslation.groupBy({
        by: ['locale', 'approvalStatus'],
        _count: { _all: true },
      }),
    ]);
    return {
      totalActiveProducts: totalProducts,
      translations: productTrs.map((t) => ({
        locale: t.locale,
        approvalStatus: t.approvalStatus,
        count: t._count._all,
      })),
    };
  }
}
