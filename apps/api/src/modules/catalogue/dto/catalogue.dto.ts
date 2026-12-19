import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  PackageUnit,
  ProductClaimType,
  ProductImageType,
  ProductStatus,
  PublicationStatus,
} from '../../../generated/prisma/client';

export class CreateCategoryDto {
  @IsString()
  @Length(2, 120)
  name!: string;

  @IsString()
  @Length(2, 140)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'Slug must be lowercase alphanumeric with hyphens',
  })
  slug!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsUUID('4')
  parentId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  displayOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isVisible?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescription?: string;
}

export class UpdateCategoryDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(2, 140)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsUUID('4')
  parentId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  displayOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  isVisible?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescription?: string;
}

export class CreateProductDto {
  @IsUUID('4')
  categoryId!: string;

  @IsString()
  @Length(2, 200)
  name!: string;

  @IsString()
  @Length(2, 220)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug!: string;

  @IsString()
  @Length(5, 400)
  shortDescription!: string;

  @IsString()
  @Length(5, 10000)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  ingredients?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  origin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  storageInstructions?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  usageInstructions?: string;

  @IsOptional()
  @IsObject()
  nutritionInfo?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  specifications?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  attributes?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescription?: string;

  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;
}

export class UpdateProductDto {
  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @IsOptional()
  @IsString()
  @Length(2, 200)
  name?: string;

  @IsOptional()
  @IsString()
  @Length(2, 220)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug?: string;

  @IsOptional()
  @IsString()
  @Length(5, 400)
  shortDescription?: string;

  @IsOptional()
  @IsString()
  @Length(5, 10000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  ingredients?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  origin?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  storageInstructions?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  usageInstructions?: string;

  @IsOptional()
  @IsObject()
  nutritionInfo?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  specifications?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  attributes?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescription?: string;

  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @IsOptional()
  @IsEnum(ProductStatus)
  productStatus?: ProductStatus;
}

export class RejectProductDto {
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class CreateVariantDto {
  @IsString()
  @Length(2, 64)
  @Matches(/^[A-Z0-9][A-Z0-9\-_]*$/, {
    message: 'SKU must be uppercase alphanumeric with hyphens or underscores',
  })
  sku!: string;

  @IsString()
  @Length(1, 120)
  variantName!: string;

  @IsInt()
  @Min(1)
  packageQuantity!: number;

  @IsEnum(PackageUnit)
  packageUnit!: PackageUnit;

  @IsInt()
  @Min(100)
  sellingPricePaise!: number;

  @IsOptional()
  @IsInt()
  @Min(100)
  compareAtPricePaise?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  weightGrams?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  lengthMm?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  widthMm?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  heightMm?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  minOrderQuantity?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxOrderQuantity?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateVariantDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  variantName?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  packageQuantity?: number;

  @IsOptional()
  @IsEnum(PackageUnit)
  packageUnit?: PackageUnit;

  @IsOptional()
  @IsInt()
  @Min(1)
  weightGrams?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  minOrderQuantity?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  maxOrderQuantity?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ProposePriceChangeDto {
  @IsInt()
  @Min(100)
  proposedPricePaise!: number;

  @IsString()
  @Length(3, 500)
  changeReason!: string;
}

export class DecidePriceProposalDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UploadProductImageDto {
  @IsString()
  @Length(1, 255)
  originalFilename!: string;

  @IsString()
  @Length(1, 100)
  mimeType!: string;

  @IsString()
  @Length(1, 255)
  altText!: string;

  @IsString()
  @Length(10, 10_000_000)
  contentBase64!: string;

  @IsOptional()
  @IsEnum(ProductImageType)
  imageType?: ProductImageType;

  @IsOptional()
  @IsInt()
  @Min(0)
  displayOrder?: number;

  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

export class CreateProductCertificateDto {
  @IsString()
  @Length(2, 120)
  certificateReference!: string;

  @IsString()
  @Length(2, 200)
  issuingAuthority!: string;

  @IsDateString()
  validFrom!: string;

  @IsOptional()
  @IsDateString()
  validUntil?: string;

  @IsString()
  @Length(3, 512)
  documentStorageKey!: string;
}

export class CreateProductClaimDto {
  @IsEnum(ProductClaimType)
  claimType!: ProductClaimType;

  @IsString()
  @Length(5, 2000)
  description!: string;

  @IsOptional()
  @IsUUID('4')
  certificateId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  supportingDocumentKey?: string;
}

export class CatalogueProductQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(140)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  featured?: boolean;

  @IsOptional()
  @IsBoolean()
  @Type(() => Boolean)
  inStockOnly?: boolean;

  @IsOptional()
  @IsString()
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'name_asc';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class AdminProductQueryDto {
  @IsOptional()
  @IsEnum(ProductStatus)
  productStatus?: ProductStatus;

  @IsOptional()
  @IsEnum(PublicationStatus)
  publicationStatus?: PublicationStatus;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
