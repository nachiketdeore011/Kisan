import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  CouponType,
  PreferredLanguage,
  PromotionCampaignStatus,
  PromotionCustomerEligibility,
  PromotionDiscountValueType,
  PromotionStackingPolicy,
  PromotionType,
  PromotionUsageStatus,
} from '../../../generated/prisma/client';

export class QuantitySlabDto {
  @ApiProperty({ example: 5 })
  @IsInt()
  @Min(1)
  minQuantity!: number;

  @ApiPropertyOptional({ example: 9 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxQuantity?: number | null;

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  discountBps?: number | null;

  @ApiPropertyOptional({ example: 5000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  discountAmountPaise?: number | null;
}

export class BundleRequiredItemDto {
  @ApiProperty()
  @IsUUID()
  productVariantId!: string;

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class BundleDefinitionDto {
  @ApiProperty({ type: [BundleRequiredItemDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => BundleRequiredItemDto)
  requiredItems!: BundleRequiredItemDto[];

  @ApiPropertyOptional({ example: 79900 })
  @IsOptional()
  @IsInt()
  @Min(1)
  bundleFixedPricePaise?: number | null;

  @ApiPropertyOptional({ example: 1500 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  bundleDiscountBps?: number | null;
}

export class BogoDefinitionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID(undefined, { each: true })
  buyVariantIds!: string[];

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  buyQuantity!: number;

  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID(undefined, { each: true })
  getVariantIds!: string[];

  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  getQuantity!: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  sameProductOnly?: boolean;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxRedemptions?: number | null;

  @ApiPropertyOptional({ example: 10000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  discountBps?: number | null;
}

export class CreatePromotionRuleInputDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  ruleName!: string;

  @ApiProperty({ enum: PromotionType })
  @IsEnum(PromotionType)
  ruleType!: PromotionType;

  @ApiProperty({ enum: PromotionDiscountValueType })
  @IsEnum(PromotionDiscountValueType)
  discountValueType!: PromotionDiscountValueType;

  @ApiPropertyOptional({ example: 1000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  discountBps?: number | null;

  @ApiPropertyOptional({ example: 15000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  discountAmountPaise?: number | null;

  @ApiPropertyOptional({ example: 20000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxDiscountAmountPaise?: number | null;

  @ApiPropertyOptional({ example: 100000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderValuePaise?: number | null;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  minOrderQuantity?: number | null;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxOrderQuantity?: number | null;

  @ApiPropertyOptional({ enum: PromotionCustomerEligibility })
  @IsOptional()
  @IsEnum(PromotionCustomerEligibility)
  customerEligibility?: PromotionCustomerEligibility;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  applicableProductIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  applicableVariantIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  applicableCategoryIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  excludedProductIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  excludedVariantIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  businessPricingTierId?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  firstOrderOnly?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  firstOrderPolicy?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  customerSegments?: string[];

  @ApiPropertyOptional({ type: [QuantitySlabDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuantitySlabDto)
  quantitySlabs?: QuantitySlabDto[];

  @ApiPropertyOptional({ type: BundleDefinitionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BundleDefinitionDto)
  bundleDefinition?: BundleDefinitionDto;

  @ApiPropertyOptional({ type: BogoDefinitionDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => BogoDefinitionDto)
  bogoDefinition?: BogoDefinitionDto;

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  priority?: number;
}

export class CreatePromotionCampaignDto {
  @ApiProperty({ example: 'HARVEST_SEASON_10' })
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9._-]+$/)
  campaignCode!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  internalDescription?: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  customerDescription!: string;

  @ApiProperty({ enum: PromotionType })
  @IsEnum(PromotionType)
  campaignType!: PromotionType;

  @ApiProperty()
  @IsDateString()
  startsAt!: string;

  @ApiProperty()
  @IsDateString()
  endsAt!: string;

  @ApiPropertyOptional({
    enum: PromotionCustomerEligibility,
    default: PromotionCustomerEligibility.B2C,
  })
  @IsOptional()
  @IsEnum(PromotionCustomerEligibility)
  customerEligibility?: PromotionCustomerEligibility;

  @ApiPropertyOptional({ enum: PreferredLanguage, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(PreferredLanguage, { each: true })
  applicableLanguages?: PreferredLanguage[];

  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @IsInt()
  @Min(1)
  priority?: number;

  @ApiPropertyOptional({
    enum: PromotionStackingPolicy,
    default: PromotionStackingPolicy.EXCLUSIVE,
  })
  @IsOptional()
  @IsEnum(PromotionStackingPolicy)
  stackingPolicy?: PromotionStackingPolicy;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  stackingGroup?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  allowWholesaleStacking?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isAutomatic?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isCustomerVisible?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  globalUsageLimit?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  perCustomerUsageLimit?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  maxTotalDiscountBudgetPaise?: number | null;

  @ApiPropertyOptional({ type: [CreatePromotionRuleInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePromotionRuleInputDto)
  rules?: CreatePromotionRuleInputDto[];
}

export class UpdatePromotionCampaignDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(180)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  internalDescription?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  customerDescription?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @ApiPropertyOptional({ enum: PromotionCustomerEligibility })
  @IsOptional()
  @IsEnum(PromotionCustomerEligibility)
  customerEligibility?: PromotionCustomerEligibility;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  priority?: number;

  @ApiPropertyOptional({ enum: PromotionStackingPolicy })
  @IsOptional()
  @IsEnum(PromotionStackingPolicy)
  stackingPolicy?: PromotionStackingPolicy;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  stackingGroup?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowWholesaleStacking?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isAutomatic?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isCustomerVisible?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  globalUsageLimit?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  perCustomerUsageLimit?: number | null;

  @ApiPropertyOptional({ type: [CreatePromotionRuleInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePromotionRuleInputDto)
  rules?: CreatePromotionRuleInputDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string;
}

export class CreateCouponDto {
  @ApiProperty({ example: 'HARVEST10' })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9._-]+$/)
  code!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiProperty()
  @IsUUID()
  campaignId!: string;

  @ApiProperty({ enum: CouponType })
  @IsEnum(CouponType)
  couponType!: CouponType;

  @ApiProperty({ enum: PromotionDiscountValueType })
  @IsEnum(PromotionDiscountValueType)
  discountValueType!: PromotionDiscountValueType;

  @ApiPropertyOptional({ example: 1000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  discountBps?: number | null;

  @ApiPropertyOptional({ example: 15000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  discountAmountPaise?: number | null;

  @ApiPropertyOptional({ example: 100000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderValuePaise?: number | null;

  @ApiPropertyOptional({ example: 20000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxDiscountAmountPaise?: number | null;

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsInt()
  @Min(1)
  globalUsageLimit?: number | null;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  perCustomerUsageLimit?: number | null;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @IsInt()
  @Min(1)
  businessSpecificLimit?: number | null;

  @ApiProperty()
  @IsDateString()
  startsAt!: string;

  @ApiProperty()
  @IsDateString()
  endsAt!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  caseSensitive?: boolean;
}

export class UpdateCouponDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  discountBps?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  discountAmountPaise?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderValuePaise?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  maxDiscountAmountPaise?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  globalUsageLimit?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  perCustomerUsageLimit?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startsAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endsAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeReason?: string;
}

export class PromotionDecisionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PromotionRequiredReasonDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class ValidateCouponDto {
  @ApiProperty({ example: 'EXAMPLE10' })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9._-]+$/)
  code!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cartId?: string;
}

export class ApplyCouponToCartDto {
  @ApiProperty({ example: 'EXAMPLE10' })
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9._-]+$/)
  code!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cartId?: string;

  @ApiPropertyOptional({ enum: ['B2C', 'B2B'] })
  @IsOptional()
  @IsString()
  orderChannel?: 'B2C' | 'B2B';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{1,128}$/)
  idempotencyKey?: string;
}

export class AddB2cCartItemDto {
  @ApiProperty()
  @IsUUID()
  productVariantId!: string;

  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class B2cCheckoutDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  addressId?: string;

  @ApiPropertyOptional({ enum: ['HOME_DELIVERY', 'COMPANY_PICKUP'], default: 'HOME_DELIVERY' })
  @IsOptional()
  @IsString()
  fulfilmentType?: 'HOME_DELIVERY' | 'COMPANY_PICKUP';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  pickupWarehouseId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedPayableTotalPaise?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{1,128}$/)
  idempotencyKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  customerNote?: string;
}

export class ListAdminCampaignsQueryDto {
  @ApiPropertyOptional({ enum: PromotionCampaignStatus })
  @IsOptional()
  @IsEnum(PromotionCampaignStatus)
  status?: PromotionCampaignStatus;

  @ApiPropertyOptional({ enum: PromotionCustomerEligibility })
  @IsOptional()
  @IsEnum(PromotionCustomerEligibility)
  customerEligibility?: PromotionCustomerEligibility;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ListAdminCouponsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  campaignId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ListPromotionUsageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  campaignId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  couponId?: string;

  @ApiPropertyOptional({ enum: PromotionUsageStatus })
  @IsOptional()
  @IsEnum(PromotionUsageStatus)
  usageStatus?: PromotionUsageStatus;

  @ApiPropertyOptional({ enum: PromotionCustomerEligibility })
  @IsOptional()
  @IsEnum(PromotionCustomerEligibility)
  customerEligibility?: PromotionCustomerEligibility;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  toDate?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class PromotionErrorEnvelopeDto {
  @ApiProperty({ example: 409 })
  statusCode!: number;

  @ApiProperty({ example: 'COUPON_NOT_ELIGIBLE' })
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: [Object] })
  details!: Array<{ field: string; code: string; message: string }>;

  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  timestamp!: string;
}
