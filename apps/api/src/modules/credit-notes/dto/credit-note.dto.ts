import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsEnum,
  IsISO8601,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  CreditNoteDocumentStatus,
  CreditNoteStatus,
  CreditNoteType,
  InvoiceDocumentFormat,
  PaymentStatusChangeSource,
  TaxSupplyType,
} from '../../../generated/prisma/client';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreditNoteAllocationInputDto {
  @ApiProperty({ format: 'uuid' })
  @IsDefined()
  @IsUUID('4')
  invoiceLineId!: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  creditedQuantity?: number;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  amountPaise?: number;
}

export class PrepareCreditNoteDto {
  @ApiProperty({ enum: CreditNoteType })
  @IsDefined()
  @IsEnum(CreditNoteType)
  creditNoteType!: CreditNoteType;

  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(5, 500)
  reason!: string;

  @ApiPropertyOptional({ type: [CreditNoteAllocationInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreditNoteAllocationInputDto)
  allocations?: CreditNoteAllocationInputDto[];

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  deliveryAdjustmentPaise?: number;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsInt()
  @Min(0)
  otherAdjustmentsPaise?: number;
}

export class ApproveCreditNoteDto {
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(5, 500)
  reason!: string;
}

export class RejectCreditNoteDto {
  @ApiProperty({ minLength: 5, maxLength: 500 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(5, 500)
  reason!: string;
}

export class ListCreditNotesQueryDto {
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
  creditNoteNumber?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  refundId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  invoiceId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  orderId?: string;

  @ApiPropertyOptional({ enum: CreditNoteStatus })
  @IsOptional()
  @IsEnum(CreditNoteStatus)
  status?: CreditNoteStatus;

  @ApiPropertyOptional({ enum: CreditNoteType })
  @IsOptional()
  @IsEnum(CreditNoteType)
  creditNoteType?: CreditNoteType;

  @ApiPropertyOptional({ example: '2026-27' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(16)
  financialYear?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  fromDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  toDate?: string;
}

export class PrepareCreditNoteResponseDto {
  @ApiProperty({ format: 'uuid' })
  creditNoteId!: string;

  @ApiProperty({ format: 'uuid' })
  refundId!: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty({ enum: CreditNoteStatus })
  status!: CreditNoteStatus;

  @ApiProperty({ enum: CreditNoteType })
  creditNoteType!: CreditNoteType;

  @ApiProperty()
  amountPaise!: number;

  @ApiProperty({ example: 'INR' })
  currency!: string;
}

export class ApproveCreditNoteResponseDto {
  @ApiProperty({ format: 'uuid' })
  creditNoteId!: string;

  @ApiProperty({ enum: CreditNoteStatus })
  status!: CreditNoteStatus;

  @ApiProperty()
  issuanceQueued!: boolean;
}

export class RejectCreditNoteResponseDto {
  @ApiProperty({ format: 'uuid' })
  creditNoteId!: string;

  @ApiProperty({ enum: CreditNoteStatus })
  status!: CreditNoteStatus;
}

export class IssueCreditNoteResponseDto {
  @ApiProperty({ format: 'uuid' })
  creditNoteId!: string;

  @ApiProperty({ example: 'CN/2026-27/0001' })
  creditNoteNumber!: string;

  @ApiProperty({ enum: CreditNoteStatus })
  status!: CreditNoteStatus;

  @ApiProperty()
  amountPaise!: number;

  @ApiProperty()
  issuedAt!: string;

  @ApiProperty({ enum: CreditNoteDocumentStatus })
  documentStatus!: CreditNoteDocumentStatus;
}

export class CreditNoteLineResponseDto {
  @ApiProperty()
  lineNumber!: number;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  invoiceLineId!: string | null;

  @ApiProperty()
  productName!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  hsnSacCode!: string;

  @ApiProperty()
  originalQuantity!: number;

  @ApiPropertyOptional({ nullable: true })
  creditedQuantity!: number | null;

  @ApiProperty()
  originalTaxableValuePaise!: number;

  @ApiProperty()
  creditedTaxableValuePaise!: number;

  @ApiProperty()
  originalGstRateBps!: number;

  @ApiProperty()
  cgstAdjustmentPaise!: number;

  @ApiProperty()
  sgstAdjustmentPaise!: number;

  @ApiProperty()
  igstAdjustmentPaise!: number;

  @ApiProperty()
  totalTaxAdjustmentPaise!: number;

  @ApiProperty()
  finalCreditedLineAmountPaise!: number;
}

export class CreditNoteStatusHistoryItemDto {
  @ApiPropertyOptional({ enum: CreditNoteStatus, nullable: true })
  previousStatus!: CreditNoteStatus | null;

  @ApiProperty({ enum: CreditNoteStatus })
  newStatus!: CreditNoteStatus;

  @ApiProperty({ enum: PaymentStatusChangeSource })
  changeSource!: PaymentStatusChangeSource;

  @ApiPropertyOptional({ nullable: true })
  reason!: string | null;

  @ApiProperty()
  recordedAt!: string;
}

export class CreditNoteDocumentMetadataDto {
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

  @ApiProperty({ enum: CreditNoteDocumentStatus })
  status!: CreditNoteDocumentStatus;

  @ApiProperty()
  attemptCount!: number;

  @ApiPropertyOptional({ nullable: true })
  generatedAt!: string | null;
}

export class AdminCreditNoteResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiPropertyOptional({ nullable: true })
  creditNoteNumber!: string | null;

  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty({ format: 'uuid' })
  refundId!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ enum: CreditNoteType })
  creditNoteType!: CreditNoteType;

  @ApiProperty({ enum: CreditNoteStatus })
  status!: CreditNoteStatus;

  @ApiPropertyOptional({ nullable: true })
  financialYear!: string | null;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ enum: TaxSupplyType })
  supplyType!: TaxSupplyType;

  @ApiProperty()
  placeOfSupplyStateName!: string;

  @ApiProperty()
  placeOfSupplyStateCode!: string;

  @ApiProperty()
  originalInvoiceNumber!: string;

  @ApiProperty()
  originalInvoiceIssuedAt!: string;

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
  originalTaxableValuePaise!: number;

  @ApiProperty()
  creditedTaxableValuePaise!: number;

  @ApiProperty()
  cgstAdjustmentPaise!: number;

  @ApiProperty()
  sgstAdjustmentPaise!: number;

  @ApiProperty()
  igstAdjustmentPaise!: number;

  @ApiProperty()
  totalTaxAdjustmentPaise!: number;

  @ApiProperty()
  deliveryAdjustmentPaise!: number;

  @ApiProperty()
  otherAdjustmentsPaise!: number;

  @ApiProperty()
  roundingAdjustmentPaise!: number;

  @ApiProperty()
  totalCreditNoteAmountPaise!: number;

  @ApiPropertyOptional({ nullable: true })
  approvalReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  approvedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  rejectionReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  rejectedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  issuedAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ type: [CreditNoteLineResponseDto] })
  lines!: CreditNoteLineResponseDto[];

  @ApiProperty({ type: [CreditNoteStatusHistoryItemDto] })
  statusHistory!: CreditNoteStatusHistoryItemDto[];

  @ApiPropertyOptional({ type: CreditNoteDocumentMetadataDto, nullable: true })
  document!: CreditNoteDocumentMetadataDto | null;
}

export class AdminCreditNoteListResponseDto {
  @ApiProperty({ type: [AdminCreditNoteResponseDto] })
  items!: AdminCreditNoteResponseDto[];

  @ApiProperty()
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class CustomerCreditNoteItemDto {
  @ApiProperty({ format: 'uuid' })
  creditNoteId!: string;

  @ApiProperty()
  creditNoteNumber!: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty()
  originalInvoiceNumber!: string;

  @ApiProperty({ enum: CreditNoteType })
  creditNoteType!: CreditNoteType;

  @ApiProperty({ enum: CreditNoteStatus })
  status!: CreditNoteStatus;

  @ApiProperty()
  currency!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  creditedTaxableValuePaise!: number;

  @ApiProperty()
  cgstAdjustmentPaise!: number;

  @ApiProperty()
  sgstAdjustmentPaise!: number;

  @ApiProperty()
  igstAdjustmentPaise!: number;

  @ApiProperty()
  totalTaxAdjustmentPaise!: number;

  @ApiProperty()
  totalCreditNoteAmountPaise!: number;

  @ApiProperty()
  issuedAt!: string;

  @ApiProperty({ enum: CreditNoteDocumentStatus })
  documentStatus!: CreditNoteDocumentStatus;

  @ApiProperty({ type: [CreditNoteLineResponseDto] })
  lines!: CreditNoteLineResponseDto[];
}

export class CustomerOrderCreditNotesResponseDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ type: [CustomerCreditNoteItemDto] })
  creditNotes!: CustomerCreditNoteItemDto[];
}

export class CreditNoteErrorDetailDto {
  @ApiProperty()
  field!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export class CreditNoteErrorEnvelopeDto {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: [CreditNoteErrorDetailDto] })
  details!: CreditNoteErrorDetailDto[];

  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  timestamp!: string;
}
