import { Type } from 'class-transformer';
import {
  IsArray,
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
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ContentBlockType, ContentPageType } from '../../../generated/prisma/client';

export class ContentBlockInputDto {
  @IsEnum(ContentBlockType)
  blockType!: ContentBlockType;

  @IsObject()
  config!: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(0)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isVisible?: boolean;

  @IsOptional()
  @IsUUID('4')
  mediaAssetId?: string;
}

export class CreateContentPageDto {
  @IsString()
  @Length(2, 200)
  title!: string;

  @IsString()
  @Length(2, 180)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  slug!: string;

  @IsEnum(ContentPageType)
  pageType!: ContentPageType;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescription?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  canonicalPath?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ContentBlockInputDto)
  blocks?: ContentBlockInputDto[];
}

export class UpdateContentPageDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  seoTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescription?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ContentBlockInputDto)
  blocks?: ContentBlockInputDto[];

  @IsString()
  @Length(3, 500)
  changeDescription!: string;
}

export class ContentDecisionDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PublishContentDto {
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;
}

export class CreateAnnouncementDto {
  @IsString()
  @Length(3, 300)
  text!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  placement?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  linkUrl?: string;

  @IsOptional()
  @IsInt()
  priority?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @IsOptional()
  @IsDateString()
  endsAt?: string;
}

export class UpdateAnnouncementDto {
  @IsOptional()
  @IsString()
  @Length(3, 300)
  text?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  priority?: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  linkUrl?: string;
}

export class UploadMediaAssetDto {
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
}
