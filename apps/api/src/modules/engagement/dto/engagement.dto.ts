import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ProductReviewStatus } from '../../../generated/prisma/client';

export class ReviewImageUploadDto {
  @IsString()
  @Length(1, 255)
  originalFilename!: string;

  @IsString()
  @Length(1, 100)
  mimeType!: string;

  @IsString()
  @Length(10, 8_000_000)
  contentBase64!: string;
}

export class CreateProductReviewDto {
  @IsUUID('4')
  orderId!: string;

  @IsOptional()
  @IsUUID('4')
  productVariantId?: string;

  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsString()
  @Length(3, 160)
  title!: string;

  @IsString()
  @Length(10, 3000)
  body!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => ReviewImageUploadDto)
  images?: ReviewImageUploadDto[];
}

export class UpdateProductReviewDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;

  @IsOptional()
  @IsString()
  @Length(3, 160)
  title?: string;

  @IsOptional()
  @IsString()
  @Length(10, 3000)
  body?: string;
}

export class ReviewModerationDecisionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminReviewsQueryDto {
  @IsOptional()
  @IsEnum(ProductReviewStatus)
  status?: ProductReviewStatus;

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
