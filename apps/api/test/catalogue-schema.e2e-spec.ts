import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import {
  ApprovalStatus,
  PackageUnit,
  ProductChangeType,
  ProductClaimType,
  ProductImageType,
  ProductStatus,
  PublicationStatus,
  UserType,
  VerificationStatus,
} from '../src/generated/prisma/client';

describe('Task 7 Product Catalogue & Category Schema (PostgreSQL integration)', () => {
  let prisma: PrismaService;
  let closeModule: () => Promise<void>;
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
    if (createdProductIds.length > 0) {
      await prisma.productChangeRequest.deleteMany({
        where: { productId: { in: createdProductIds } },
      });
      await prisma.productPriceHistory.deleteMany({
        where: { productVariant: { productId: { in: createdProductIds } } },
      });
      await prisma.productClaim.deleteMany({
        where: { productId: { in: createdProductIds } },
      });
      await prisma.productCertificate.deleteMany({
        where: { productId: { in: createdProductIds } },
      });
      await prisma.productVariant.deleteMany({
        where: { productId: { in: createdProductIds } },
      });
      await prisma.product.deleteMany({
        where: { id: { in: createdProductIds } },
      });
    }
    for (const categoryId of [...createdCategoryIds].reverse()) {
      await prisma.category.deleteMany({ where: { id: categoryId } });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await closeModule();
  });

  it('enforces category hierarchy, cycle prevention, uniqueness, and product-variant-image rules', async () => {
    const suffix = Date.now().toString().slice(-6);

    const staffUser = await prisma.user.create({
      data: {
        mobileNumber: `+919700${suffix}1`,
        userType: UserType.STAFF,
      },
    });
    createdUserIds.push(staffUser.id);

    const parentCategory = await prisma.category.create({
      data: {
        name: `[DEV-TEST] Cold-Pressed Oils ${suffix}`,
        slug: `dev-test-oils-${suffix}`,
        displayOrder: 1,
      },
    });
    createdCategoryIds.push(parentCategory.id);

    const childCategory = await prisma.category.create({
      data: {
        name: `[DEV-TEST] Groundnut Oils ${suffix}`,
        slug: `dev-test-groundnut-${suffix}`,
        parentId: parentCategory.id,
        displayOrder: 1,
      },
    });
    createdCategoryIds.push(childCategory.id);

    await expect(
      prisma.category.update({
        where: { id: parentCategory.id },
        data: { parentId: childCategory.id },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.category.create({
        data: {
          name: '[DEV-TEST] Duplicate Slug',
          slug: `dev-test-oils-${suffix}`,
        },
      }),
    ).rejects.toThrow();

    const product = await prisma.product.create({
      data: {
        categoryId: childCategory.id,
        name: `[DEV-TEST] Wood-Pressed Groundnut Oil ${suffix}`,
        slug: `dev-test-groundnut-oil-${suffix}`,
        shortDescription: 'Development test fixture product.',
        description: 'Development test fixture description.',
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        createdByUserId: staffUser.id,
      },
    });
    createdProductIds.push(product.id);

    await expect(prisma.category.delete({ where: { id: childCategory.id } })).rejects.toThrow();

    const variant = await prisma.productVariant.create({
      data: {
        productId: product.id,
        sku: `DEV-TEST-SKU-${suffix}-500ML`,
        variantName: '500 ml',
        packageQuantity: 500,
        packageUnit: PackageUnit.ML,
        sellingPricePaise: 10000,
      },
    });
    expect(variant.currency).toBe('INR');

    await expect(
      prisma.productVariant.create({
        data: {
          productId: product.id,
          sku: `DEV-TEST-SKU-${suffix}-500ML`,
          variantName: 'Duplicate SKU',
          packageQuantity: 1,
          packageUnit: PackageUnit.L,
          sellingPricePaise: 10000,
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.productVariant.create({
        data: {
          productId: product.id,
          sku: `DEV-TEST-SKU-${suffix}-BADQTY`,
          variantName: 'Invalid Quantity',
          packageQuantity: 0,
          packageUnit: PackageUnit.ML,
          sellingPricePaise: 10000,
        },
      }),
    ).rejects.toThrow();

    await prisma.productImage.create({
      data: {
        productId: product.id,
        storageKey: `dev-test/products/${suffix}/primary.webp`,
        altText: 'Dev test primary image',
        displayOrder: 0,
        imageType: ProductImageType.GALLERY,
        isPrimary: true,
      },
    });

    await expect(
      prisma.productImage.create({
        data: {
          productId: product.id,
          storageKey: `dev-test/products/${suffix}/second-primary.webp`,
          altText: 'Dev test conflicting primary image',
          displayOrder: 1,
          imageType: ProductImageType.GALLERY,
          isPrimary: true,
        },
      }),
    ).rejects.toThrow();
  });

  it('enforces claims evidence, immutable price history, and revision approval integrity', async () => {
    const suffix = (Date.now() + 2).toString().slice(-6);

    const staffUser = await prisma.user.create({
      data: {
        mobileNumber: `+919600${suffix}1`,
        userType: UserType.STAFF,
      },
    });
    createdUserIds.push(staffUser.id);

    const adminUser = await prisma.user.create({
      data: {
        mobileNumber: `+919600${suffix}2`,
        userType: UserType.STAFF,
      },
    });
    createdUserIds.push(adminUser.id);

    const category = await prisma.category.create({
      data: {
        name: `[DEV-TEST] Natural Salts ${suffix}`,
        slug: `dev-test-salts-${suffix}`,
      },
    });
    createdCategoryIds.push(category.id);

    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        name: `[DEV-TEST] Mineral Pink Salt ${suffix}`,
        slug: `dev-test-pink-salt-${suffix}`,
        shortDescription: 'Natural mineral salt test fixture.',
        description: 'Published baseline description.',
        productStatus: ProductStatus.ACTIVE,
        publicationStatus: PublicationStatus.PUBLISHED,
        createdByUserId: staffUser.id,
      },
    });
    createdProductIds.push(product.id);

    const variant = await prisma.productVariant.create({
      data: {
        productId: product.id,
        sku: `DEV-TEST-SALT-${suffix}-1KG`,
        variantName: '1 kg',
        packageQuantity: 1,
        packageUnit: PackageUnit.KG,
        sellingPricePaise: 10000,
      },
    });

    await expect(
      prisma.productClaim.create({
        data: {
          productId: product.id,
          claimType: ProductClaimType.CERTIFIED_ORGANIC,
          description: 'Verified organic without certificate',
          verificationStatus: VerificationStatus.VERIFIED,
          verifiedByUserId: adminUser.id,
        },
      }),
    ).rejects.toThrow();

    const naturalClaim = await prisma.productClaim.create({
      data: {
        productId: product.id,
        claimType: ProductClaimType.NATURAL,
        description: 'Natural unrefined mineral salt',
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedByUserId: adminUser.id,
        verifiedAt: new Date(),
      },
    });
    expect(naturalClaim.claimType).toBe(ProductClaimType.NATURAL);

    await expect(
      prisma.productPriceHistory.create({
        data: {
          productVariantId: variant.id,
          previousPricePaise: 10000,
          proposedPricePaise: 12000,
          approvedPricePaise: 12000,
          changedByUserId: staffUser.id,
          approvedByUserId: staffUser.id,
          changeReason: 'Self-approval must fail',
          approvalStatus: ApprovalStatus.APPROVED,
          effectiveAt: new Date(),
        },
      }),
    ).rejects.toThrow();

    const pendingPrice = await prisma.productPriceHistory.create({
      data: {
        productVariantId: variant.id,
        previousPricePaise: 10000,
        proposedPricePaise: 12000,
        changedByUserId: staffUser.id,
        changeReason: 'Pending proposal must not mutate published variant price',
        approvalStatus: ApprovalStatus.PENDING,
      },
    });

    const unchangedVariant = await prisma.productVariant.findUniqueOrThrow({
      where: { id: variant.id },
    });
    expect(pendingPrice.approvalStatus).toBe(ApprovalStatus.PENDING);
    expect(unchangedVariant.sellingPricePaise).toBe(10000);

    await expect(
      prisma.productChangeRequest.create({
        data: {
          productId: product.id,
          changeType: ProductChangeType.UPDATE_DETAILS,
          revisionNumber: 1,
          proposedPayload: { description: 'Proposed revision' },
          changeSummary: 'Reject without reason must fail',
          approvalStatus: ApprovalStatus.REJECTED,
          submittedByUserId: staffUser.id,
          reviewedByUserId: adminUser.id,
        },
      }),
    ).rejects.toThrow();

    const pendingRevision = await prisma.productChangeRequest.create({
      data: {
        productId: product.id,
        changeType: ProductChangeType.UPDATE_DETAILS,
        revisionNumber: 1,
        proposedPayload: { description: 'Draft edited description awaiting admin approval' },
        previousSnapshot: { description: product.description },
        changeSummary: 'Updated description pending main admin approval',
        approvalStatus: ApprovalStatus.PENDING,
        submittedByUserId: staffUser.id,
      },
    });

    const publishedProduct = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    expect(pendingRevision.approvalStatus).toBe(ApprovalStatus.PENDING);
    expect(publishedProduct.description).toBe('Published baseline description.');
  });
});
