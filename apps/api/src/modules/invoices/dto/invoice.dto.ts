import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDefined,
  IsEnum,
  IsISO8601,
  IsInt,
  IsNotEmpty,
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
  DeliveryTaxPolicy,
  DiscountAllocationPolicy,
  InvoiceDocumentFormat,
  InvoiceDocumentStatus,
  InvoiceRoundingPolicy,
  InvoiceStatus,
  InvoiceType,
  OrderStatus,
  TaxSupplyType,
} from '../../../generated/prisma/client';
import { GSTIN_FORMAT_REGEX } from '../gst-state-codes';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class GenerateInvoiceDto {
  @ApiPropertyOptional({ enum: InvoiceType })
  @IsOptional()
  @IsEnum(InvoiceType)
  invoiceType?: InvoiceType;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class VoidInvoiceDto {
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(5, 500)
  reason!: string;
}

export class ListInvoicesQueryDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(40)
  invoiceNumber?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  orderId?: string;

  @ApiPropertyOptional({ enum: InvoiceType })
  @IsOptional()
  @IsEnum(InvoiceType)
  invoiceType?: InvoiceType;

  @ApiPropertyOptional({ example: '2026-27' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(16)
  financialYear?: string;

  @ApiPropertyOptional({ enum: InvoiceStatus })
  @IsOptional()
  @IsEnum(InvoiceStatus)
  status?: InvoiceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  fromDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  toDate?: string;
}

export class UpsertCompanyTaxProfileDto {
  @ApiProperty({ maxLength: 200 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  legalBusinessName!: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(200)
  tradeName?: string;

  @ApiProperty({ maxLength: 15 })
  @IsDefined()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(GSTIN_FORMAT_REGEX, { message: 'GSTIN must match 15-character Indian GSTIN format' })
  gstin!: string;

  @ApiProperty({ maxLength: 255 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  registeredAddressLine1!: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(255)
  registeredAddressLine2?: string;

  @ApiProperty({ maxLength: 100 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city!: string;

  @ApiProperty({ maxLength: 100 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  stateName!: string;

  @ApiProperty({ maxLength: 2 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @Matches(/^[0-9]{2}$/)
  stateCode!: string;

  @ApiProperty({ maxLength: 10 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(10)
  pinCode!: string;

  @ApiPropertyOptional({ maxLength: 20 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(20)
  contactPhone?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(255)
  contactEmail?: string;

  @ApiPropertyOptional({ maxLength: 512 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(512)
  logoStorageKey?: string;

  @ApiPropertyOptional({ default: 'INV', maxLength: 16 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z0-9-]{2,16}$/)
  invoiceSeries?: string;

  @ApiPropertyOptional({ default: 'CN', maxLength: 16 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z0-9-]{2,16}$/)
  creditNoteSeries?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  autoIssueCreditNotesOnApproved?: boolean;

  @ApiPropertyOptional({ default: 4, minimum: 1, maximum: 12 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  financialYearStartMonth?: number;

  @ApiPropertyOptional({ enum: OrderStatus, default: OrderStatus.DISPATCHED })
  @IsOptional()
  @IsEnum(OrderStatus)
  deliveryTriggerStatus?: OrderStatus;

  @ApiPropertyOptional({ enum: OrderStatus, default: OrderStatus.READY_FOR_PICKUP })
  @IsOptional()
  @IsEnum(OrderStatus)
  pickupTriggerStatus?: OrderStatus;

  @ApiPropertyOptional({
    enum: DiscountAllocationPolicy,
    default: DiscountAllocationPolicy.EXISTING_ORDER_ALLOCATION,
  })
  @IsOptional()
  @IsEnum(DiscountAllocationPolicy)
  discountAllocationPolicy?: DiscountAllocationPolicy;

  @ApiPropertyOptional({ enum: InvoiceRoundingPolicy, default: InvoiceRoundingPolicy.NONE })
  @IsOptional()
  @IsEnum(InvoiceRoundingPolicy)
  roundingPolicy?: InvoiceRoundingPolicy;

  @ApiPropertyOptional({ enum: DeliveryTaxPolicy, default: DeliveryTaxPolicy.NO_TAX })
  @IsOptional()
  @IsEnum(DeliveryTaxPolicy)
  deliveryChargeTaxPolicy?: DeliveryTaxPolicy;

  @ApiPropertyOptional({ maxLength: 16 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(16)
  deliveryChargeHsnSacCode?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 10000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  deliveryChargeGstRateBps?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(2000)
  invoiceTerms?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  caReviewerReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  effectiveFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  effectiveTo?: string;
}

export class UpsertProductTaxClassificationDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  productVariantId?: string;

  @ApiProperty({ maxLength: 16 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(2, 16)
  hsnSacCode!: string;

  @ApiProperty({ description: 'GST rate in basis points (e.g., 500 = 5%, 1200 = 12%)' })
  @IsDefined()
  @IsInt()
  @Min(0)
  @Max(10000)
  taxRateBps!: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isTaxExempt?: boolean;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  taxCategoryLabel?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(120)
  verifiedByCaReference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  effectiveFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  effectiveTo?: string;
}

export class GenerateInvoiceResponseDto {
  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ example: 'INV/2026-27/0001' })
  invoiceNumber!: string;

  @ApiProperty({ enum: InvoiceStatus })
  status!: InvoiceStatus;

  @ApiProperty()
  amountPaise!: number;

  @ApiProperty({ example: 'INR' })
  currency!: string;

  @ApiProperty()
  issuedAt!: string;

  @ApiProperty({ enum: InvoiceDocumentStatus })
  documentStatus!: InvoiceDocumentStatus;
}

export class InvoiceLineResponseDto {
  @ApiProperty()
  lineNumber!: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  productId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  productVariantId!: string | null;

  @ApiProperty()
  productName!: string;

  @ApiPropertyOptional({ nullable: true })
  variantName!: string | null;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  hsnSacCode!: string;

  @ApiProperty()
  quantity!: number;

  @ApiProperty()
  unitPricePaise!: number;

  @ApiProperty()
  grossLineAmountPaise!: number;

  @ApiProperty()
  discountAllocationPaise!: number;

  @ApiProperty()
  taxableValuePaise!: number;

  @ApiProperty()
  gstRateBps!: number;

  @ApiProperty()
  cgstRateBps!: number;

  @ApiProperty()
  sgstRateBps!: number;

  @ApiProperty()
  igstRateBps!: number;

  @ApiProperty()
  cgstAmountPaise!: number;

  @ApiProperty()
  sgstAmountPaise!: number;

  @ApiProperty()
  igstAmountPaise!: number;

  @ApiProperty()
  totalTaxAmountPaise!: number;

  @ApiProperty()
  finalLineAmountPaise!: number;
}

export class InvoiceDocumentMetadataDto {
  @ApiProperty({ enum: InvoiceDocumentFormat })
  format!: InvoiceDocumentFormat;

  @ApiProperty()
  fileName!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiPropertyOptional({ nullable: true })
  fileSizeBytes!: number | null;

  @ApiPropertyOptional({ nullable: true })
  sha256Checksum!: string | null;

  @ApiProperty({ enum: InvoiceDocumentStatus })
  status!: InvoiceDocumentStatus;

  @ApiProperty()
  attemptCount!: number;

  @ApiPropertyOptional({ nullable: true })
  generatedAt!: string | null;
}

export class AdminInvoiceResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  invoiceNumber!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ format: 'uuid' })
  paymentId!: string;

  @ApiProperty({ enum: InvoiceType })
  invoiceType!: InvoiceType;

  @ApiProperty({ enum: InvoiceStatus })
  status!: InvoiceStatus;

  @ApiProperty()
  financialYear!: string;

  @ApiProperty()
  invoiceSeries!: string;

  @ApiProperty()
  sequenceNumber!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ enum: TaxSupplyType })
  supplyType!: TaxSupplyType;

  @ApiProperty()
  placeOfSupplyStateName!: string;

  @ApiProperty()
  placeOfSupplyStateCode!: string;

  @ApiProperty()
  sellerLegalName!: string;

  @ApiProperty()
  sellerGstin!: string;

  @ApiProperty()
  sellerStateName!: string;

  @ApiProperty()
  sellerStateCode!: string;

  @ApiProperty()
  sellerAddressSnapshot!: unknown;

  @ApiProperty()
  buyerName!: string;

  @ApiPropertyOptional({ nullable: true })
  buyerGstin!: string | null;

  @ApiProperty()
  buyerGstinVerified!: boolean;

  @ApiProperty()
  buyerBillingAddressSnapshot!: unknown;

  @ApiPropertyOptional({ nullable: true })
  buyerShippingAddressSnapshot!: unknown;

  @ApiProperty()
  totalItemValuePaise!: number;

  @ApiProperty()
  discountAmountPaise!: number;

  @ApiProperty()
  taxableValuePaise!: number;

  @ApiProperty()
  cgstAmountPaise!: number;

  @ApiProperty()
  sgstAmountPaise!: number;

  @ApiProperty()
  igstAmountPaise!: number;

  @ApiProperty()
  totalTaxAmountPaise!: number;

  @ApiProperty()
  deliveryChargePaise!: number;

  @ApiProperty()
  deliveryTaxableValuePaise!: number;

  @ApiProperty()
  deliveryTaxRateBps!: number;

  @ApiProperty()
  packagingFeePaise!: number;

  @ApiProperty()
  roundingAdjustmentPaise!: number;

  @ApiProperty()
  grandTotalPaise!: number;

  @ApiProperty()
  isManualIssuance!: boolean;

  @ApiProperty()
  issuedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  voidedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  voidReason!: string | null;

  @ApiProperty({ type: [InvoiceLineResponseDto] })
  lines!: InvoiceLineResponseDto[];

  @ApiPropertyOptional({ type: InvoiceDocumentMetadataDto, nullable: true })
  document!: InvoiceDocumentMetadataDto | null;
}

export class AdminInvoiceListResponseDto {
  @ApiProperty({ type: [AdminInvoiceResponseDto] })
  items!: AdminInvoiceResponseDto[];

  @ApiProperty()
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class CustomerInvoiceResponseDto {
  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty()
  invoiceNumber!: string;

  @ApiProperty({ enum: InvoiceType })
  invoiceType!: InvoiceType;

  @ApiProperty({ enum: InvoiceStatus })
  status!: InvoiceStatus;

  @ApiProperty()
  financialYear!: string;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ enum: TaxSupplyType })
  supplyType!: TaxSupplyType;

  @ApiProperty()
  placeOfSupplyStateName!: string;

  @ApiProperty()
  placeOfSupplyStateCode!: string;

  @ApiProperty()
  sellerLegalName!: string;

  @ApiProperty()
  sellerGstin!: string;

  @ApiProperty()
  buyerName!: string;

  @ApiPropertyOptional({ nullable: true })
  buyerGstin!: string | null;

  @ApiProperty()
  buyerGstinVerified!: boolean;

  @ApiProperty()
  buyerBillingAddressSnapshot!: unknown;

  @ApiProperty()
  totalItemValuePaise!: number;

  @ApiProperty()
  discountAmountPaise!: number;

  @ApiProperty()
  taxableValuePaise!: number;

  @ApiProperty()
  cgstAmountPaise!: number;

  @ApiProperty()
  sgstAmountPaise!: number;

  @ApiProperty()
  igstAmountPaise!: number;

  @ApiProperty()
  totalTaxAmountPaise!: number;

  @ApiProperty()
  deliveryChargePaise!: number;

  @ApiProperty()
  packagingFeePaise!: number;

  @ApiProperty()
  roundingAdjustmentPaise!: number;

  @ApiProperty()
  grandTotalPaise!: number;

  @ApiProperty()
  issuedAt!: string;

  @ApiProperty({ enum: InvoiceDocumentStatus })
  documentStatus!: InvoiceDocumentStatus;

  @ApiProperty({ type: [InvoiceLineResponseDto] })
  lines!: InvoiceLineResponseDto[];
}

export class InvoiceErrorDetailDto {
  @ApiProperty()
  field!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export class InvoiceErrorEnvelopeDto {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: [InvoiceErrorDetailDto] })
  details!: InvoiceErrorDetailDto[];

  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  timestamp!: string;
}
