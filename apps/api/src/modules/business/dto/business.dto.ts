import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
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
  ApprovalStatus,
  BusinessAccountStatus,
  BusinessDocumentReviewStatus,
  BusinessDocumentType,
  BusinessMembershipRole,
  BusinessType,
  BusinessVerificationStatus,
  FulfilmentType,
  OrderChannel,
  OrderStatus,
  PaymentMethod,
} from '../../../generated/prisma/client';

export enum BusinessApplicationReviewDecision {
  UNDER_REVIEW = 'UNDER_REVIEW',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  ADDITIONAL_INFORMATION_REQUIRED = 'ADDITIONAL_INFORMATION_REQUIRED',
}

export enum BusinessDocumentReviewDecision {
  APPROVED = 'APPROVED',
  VERIFIED = 'VERIFIED',
  REJECTED = 'REJECTED',
}

export class BusinessErrorDetailDto {
  @ApiProperty()
  field!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export class BusinessErrorEnvelopeDto {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: [BusinessErrorDetailDto] })
  details!: BusinessErrorDetailDto[];

  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  timestamp!: string;
}

export class SubmitBusinessApplicationDto {
  @ApiProperty({ example: 'Sahyadri Fresh Mart Pvt Ltd' })
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  businessName!: string;

  @ApiPropertyOptional({ example: 'Sahyadri Fresh Mart' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  displayName?: string;

  @ApiProperty({ enum: BusinessType })
  @IsEnum(BusinessType)
  businessType!: BusinessType;

  @ApiPropertyOptional({ example: 'RETAIL_STORE' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  businessCategoryCode?: string;

  @ApiPropertyOptional({ example: '27AABCU9603R1ZM' })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/)
  gstin?: string;

  @ApiPropertyOptional({ example: 'REGULAR' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  gstRegistrationType?: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  businessAddressLine1!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  businessAddressLine2?: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  city!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  state!: string;

  @ApiProperty({ example: '422001' })
  @IsString()
  @Matches(/^[0-9]{6}$/)
  pinCode!: string;

  @ApiPropertyOptional({ default: 'IN' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  country?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  billingAddressLine1?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  billingAddressLine2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  billingCity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  billingState?: string;

  @ApiPropertyOptional({ example: '422001' })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{6}$/)
  billingPinCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultDeliveryAddressId?: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  contactPersonName!: string;

  @ApiProperty({ example: '+919822001122' })
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  contactPhone!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  contactEmail?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Set true only after required verification documents are uploaded',
  })
  @IsOptional()
  @IsBoolean()
  submitForReview?: boolean;
}

export class UpdateBusinessProfileDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  displayName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  businessName?: string;

  @ApiPropertyOptional({ enum: BusinessType })
  @IsOptional()
  @IsEnum(BusinessType)
  businessType?: BusinessType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  businessCategoryCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/)
  gstin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  businessAddressLine1?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  businessAddressLine2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{6}$/)
  pinCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(255)
  billingAddressLine1?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  billingAddressLine2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  billingCity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  billingState?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{6}$/)
  billingPinCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  defaultDeliveryAddressId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  contactPersonName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(20)
  contactPhone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  contactEmail?: string;
}

export class UploadBusinessDocumentBodyDto {
  @ApiProperty({ enum: BusinessDocumentType })
  @IsEnum(BusinessDocumentType)
  documentType!: BusinessDocumentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  replacesDocumentId?: string;

  @ApiPropertyOptional({ example: '2028-12-31' })
  @IsOptional()
  @IsDateString()
  expiryDate?: string;
}

export class CreateBusinessMembershipDto {
  @ApiProperty()
  @IsUUID()
  userId!: string;

  @ApiPropertyOptional({ enum: BusinessMembershipRole, default: BusinessMembershipRole.BUYER })
  @IsOptional()
  @IsEnum(BusinessMembershipRole)
  membershipRole?: BusinessMembershipRole;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  grantedPermissions?: string[];
}

export class ListAdminBusinessApplicationsQueryDto {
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

  @ApiPropertyOptional({ enum: BusinessVerificationStatus })
  @IsOptional()
  @IsEnum(BusinessVerificationStatus)
  verificationStatus?: BusinessVerificationStatus;

  @ApiPropertyOptional({ enum: BusinessAccountStatus })
  @IsOptional()
  @IsEnum(BusinessAccountStatus)
  accountStatus?: BusinessAccountStatus;
}

export class ReviewBusinessApplicationDto {
  @ApiProperty({ enum: BusinessApplicationReviewDecision })
  @IsEnum(BusinessApplicationReviewDecision)
  decision!: BusinessApplicationReviewDecision;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  gstinVerified?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  gstRegistrationType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  contactPhoneVerified?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  adminNotes?: string;
}

export class SuspendBusinessAccountDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class ReviewBusinessDocumentDto {
  @ApiProperty({ enum: BusinessDocumentReviewDecision })
  @IsEnum(BusinessDocumentReviewDecision)
  decision!: BusinessDocumentReviewDecision;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class CreateBusinessPricingTierDto {
  @ApiProperty({ example: 'DISTRIBUTOR' })
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  tierCode!: string;

  @ApiProperty({ example: 'Authorized Distributor Tier' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  tierName!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  applicableBusinessCategories?: string[];

  @ApiProperty()
  @IsDateString()
  effectiveFrom!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateBusinessPricingTierDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  tierName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  applicableBusinessCategories?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateBusinessPricingRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  minQuantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  maxQuantity?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  unitPricePaise?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  changeReason!: string;
}

export class CreateBusinessPricingRuleDto {
  @ApiProperty()
  @IsUUID()
  pricingTierId!: string;

  @ApiProperty()
  @IsUUID()
  productVariantId!: string;

  @ApiProperty({ example: 10 })
  @IsInt()
  @Min(1)
  minQuantity!: number;

  @ApiPropertyOptional({ example: 24 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxQuantity?: number | null;

  @ApiProperty({ example: 47500 })
  @IsInt()
  @Min(1)
  unitPricePaise!: number;

  @ApiPropertyOptional({ default: 'INR' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @ApiProperty()
  @IsDateString()
  effectiveFrom!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  changeReason!: string;
}

export class ApproveBusinessPricingRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RejectBusinessPricingRuleDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class AssignBusinessPricingTierDto {
  @ApiProperty()
  @IsUUID()
  pricingTierId!: string;

  @ApiProperty()
  @IsDateString()
  effectiveFrom!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  assignmentReason!: string;
}

export class ListBusinessPricingHistoryQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  productVariantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  pricingTierId?: string;
}

export class UpdateBusinessControlsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderValuePaise?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  maxOrderQuantity?: number | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedCategoryIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  restrictedCategoryIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedPostalCodes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowRetailPriceFallback?: boolean;
}

export class UpsertVariantCommercialControlDto {
  @ApiProperty({ example: 5 })
  @IsInt()
  @Min(1)
  minOrderQuantity!: number;

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxOrderQuantity?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isB2bOrderable?: boolean;
}

export class UpsertBusinessCategoryConfigDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  displayName!: string;

  @ApiProperty({ enum: BusinessType })
  @IsEnum(BusinessType)
  businessType!: BusinessType;

  @ApiProperty({ enum: BusinessDocumentType, isArray: true })
  @IsArray()
  @IsEnum(BusinessDocumentType, { each: true })
  requiredDocumentTypes!: BusinessDocumentType[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateBusinessCommerceConfigurationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  defaultMinOrderValuePaise?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  defaultMaxOrderQuantity?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowRetailPriceFallbackDefault?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedCategoryIdsGlobal?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1024)
  @Max(20 * 1024 * 1024)
  maxDocumentSizeBytes?: number;
}

export class AddBusinessCartItemDto {
  @ApiProperty()
  @IsUUID()
  productVariantId!: string;

  @ApiProperty({ example: 10 })
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class UpdateBusinessCartItemDto {
  @ApiProperty({ example: 15 })
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class CheckoutLineOverrideItemDto {
  @ApiProperty()
  @IsUUID()
  productVariantId!: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  quantity!: number;

  @ApiPropertyOptional({
    description: 'If supplied by frontend, verified strictly against authoritative server price',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  unitPricePaise?: number;
}

export class CreateBusinessOrderDto {
  @ApiPropertyOptional({ type: [CheckoutLineOverrideItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => CheckoutLineOverrideItemDto)
  items?: CheckoutLineOverrideItemDto[];

  @ApiPropertyOptional({
    description: 'Optional client-claimed total verified against server computation',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedTotalPaise?: number;

  @ApiPropertyOptional({ enum: FulfilmentType, default: FulfilmentType.HOME_DELIVERY })
  @IsOptional()
  @IsEnum(FulfilmentType)
  fulfilmentType?: FulfilmentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  addressId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  pickupWarehouseId?: string;

  @ApiPropertyOptional({ enum: PaymentMethod })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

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

  @ApiPropertyOptional({
    description: 'Server-issued quote expiry timestamp for price-change verification',
  })
  @IsOptional()
  @IsDateString()
  quoteExpiresAt?: string;

  @ApiPropertyOptional({ description: 'Server-quoted subtotal for price-change detection' })
  @IsOptional()
  @IsInt()
  @Min(1)
  quotedSubtotalPaise?: number;
}

export class QuoteBusinessPricingItemDto {
  @ApiProperty()
  @IsUUID()
  variantId!: string;

  @ApiProperty({ example: 20 })
  @IsInt()
  @Min(1)
  quantity!: number;
}

export class QuoteBusinessPricingDto {
  @ApiProperty({ type: [QuoteBusinessPricingItemDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ValidateNested({ each: true })
  @Type(() => QuoteBusinessPricingItemDto)
  items!: QuoteBusinessPricingItemDto[];
}

export class BusinessCatalogueQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

export class VariantPricingQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity?: number;
}

export class ListBusinessOrdersQueryDto {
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

export class BusinessProfileResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  customerId!: string;

  @ApiProperty()
  businessName!: string;

  @ApiPropertyOptional()
  displayName!: string | null;

  @ApiProperty({ enum: BusinessType })
  businessType!: BusinessType;

  @ApiPropertyOptional()
  businessCategoryCode!: string | null;

  @ApiPropertyOptional()
  gstin!: string | null;

  @ApiPropertyOptional()
  gstRegistrationType!: string | null;

  @ApiPropertyOptional()
  gstinVerified!: boolean | null;

  @ApiProperty()
  businessAddressLine1!: string;

  @ApiPropertyOptional()
  businessAddressLine2!: string | null;

  @ApiProperty()
  city!: string;

  @ApiProperty()
  state!: string;

  @ApiPropertyOptional()
  stateCode!: string | null;

  @ApiProperty()
  pinCode!: string;

  @ApiProperty()
  country!: string;

  @ApiPropertyOptional()
  billingAddressLine1!: string | null;

  @ApiPropertyOptional()
  billingCity!: string | null;

  @ApiPropertyOptional()
  billingState!: string | null;

  @ApiPropertyOptional()
  billingPinCode!: string | null;

  @ApiPropertyOptional()
  defaultDeliveryAddressId!: string | null;

  @ApiProperty()
  contactPersonName!: string;

  @ApiProperty()
  contactPhone!: string;

  @ApiProperty()
  contactPhoneVerified!: boolean;

  @ApiPropertyOptional()
  contactEmail!: string | null;

  @ApiProperty({ enum: BusinessAccountStatus })
  accountStatus!: BusinessAccountStatus;

  @ApiProperty({ enum: BusinessVerificationStatus })
  verificationStatus!: BusinessVerificationStatus;

  @ApiProperty()
  requiresAdvancePayment!: boolean;

  @ApiPropertyOptional()
  rejectionReason!: string | null;

  @ApiPropertyOptional()
  additionalInfoRequestReason!: string | null;

  @ApiPropertyOptional()
  suspensionReason!: string | null;

  @ApiPropertyOptional()
  submittedAt!: string | null;

  @ApiPropertyOptional()
  approvedAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class BusinessDocumentResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  businessProfileId!: string;

  @ApiProperty({ enum: BusinessDocumentType })
  documentType!: BusinessDocumentType;

  @ApiProperty()
  originalFilename!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiProperty()
  fileSizeBytes!: number;

  @ApiPropertyOptional()
  sha256Checksum!: string | null;

  @ApiProperty({ enum: BusinessDocumentReviewStatus })
  reviewStatus!: BusinessDocumentReviewStatus;

  @ApiPropertyOptional()
  rejectionReason!: string | null;

  @ApiPropertyOptional()
  replacesDocumentId!: string | null;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  uploadedAt!: string;

  @ApiPropertyOptional()
  reviewedAt!: string | null;
}

export class BusinessOrderSummaryDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: OrderChannel })
  orderChannel!: OrderChannel;

  @ApiProperty({ enum: OrderStatus })
  orderStatus!: OrderStatus;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  productSubtotalPaise!: number;

  @ApiProperty()
  totalPayablePaise!: number;

  @ApiProperty()
  createdAt!: string;

  @ApiPropertyOptional()
  confirmedAt!: string | null;
}

export class BusinessPricingBreakDto {
  @ApiProperty()
  ruleId!: string;

  @ApiProperty()
  minQuantity!: number;

  @ApiPropertyOptional()
  maxQuantity!: number | null;

  @ApiProperty()
  unitPricePaise!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  effectiveFrom!: string;

  @ApiPropertyOptional()
  effectiveTo!: string | null;

  @ApiProperty({ enum: ApprovalStatus })
  approvalStatus!: ApprovalStatus;
}
