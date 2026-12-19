import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsDefined,
  IsEnum,
  IsISO8601,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  PaymentProvider,
  PaymentStatusChangeSource,
  RefundAttemptStatus,
  RefundStatus,
} from '../../../../generated/prisma/client';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateRefundDto {
  @ApiProperty({ example: 25000, description: 'Refund amount in positive integer paise' })
  @IsDefined()
  @IsInt()
  @Min(1)
  amountPaise!: number;

  @ApiPropertyOptional({ example: 'INR', default: 'INR' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsIn(['INR'])
  currency?: string;

  @ApiProperty({
    minLength: 5,
    maxLength: 500,
    example: 'Customer returned unopened bottle within return window',
  })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(5, 500)
  reason!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ApproveRefundDto {
  @ApiProperty({
    minLength: 5,
    maxLength: 500,
    example: 'Verified return inspection passed by operations team',
  })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(5, 500)
  reason!: string;
}

export class RejectRefundDto {
  @ApiProperty({
    minLength: 5,
    maxLength: 500,
    example: 'Returned item failed quality inspection',
  })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(5, 500)
  reason!: string;
}

export class ListRefundsQueryDto {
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

  @ApiPropertyOptional({ enum: RefundStatus })
  @IsOptional()
  @IsEnum(RefundStatus)
  status?: RefundStatus;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  orderId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  paymentId?: string;

  @ApiPropertyOptional({ description: 'ISO 8601 start timestamp' })
  @IsOptional()
  @IsISO8601()
  fromDate?: string;

  @ApiPropertyOptional({ description: 'ISO 8601 end timestamp' })
  @IsOptional()
  @IsISO8601()
  toDate?: string;
}

export class AdminRefundAttemptDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  attemptNumber!: number;

  @ApiProperty({ enum: PaymentProvider })
  provider!: PaymentProvider;

  @ApiProperty({ enum: RefundAttemptStatus })
  attemptStatus!: RefundAttemptStatus;

  @ApiPropertyOptional({ nullable: true })
  providerRefundRef!: string | null;

  @ApiProperty()
  requestedAmountPaise!: number;

  @ApiProperty()
  currency!: string;

  @ApiPropertyOptional({ nullable: true })
  errorCode!: string | null;

  @ApiPropertyOptional({ nullable: true })
  safeFailureMessage!: string | null;

  @ApiProperty()
  startedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  completedAt!: string | null;
}

export class AdminRefundStatusHistoryDto {
  @ApiPropertyOptional({ enum: RefundStatus, nullable: true })
  previousStatus!: RefundStatus | null;

  @ApiProperty({ enum: RefundStatus })
  newStatus!: RefundStatus;

  @ApiProperty({ enum: PaymentStatusChangeSource })
  changeSource!: PaymentStatusChangeSource;

  @ApiPropertyOptional({ nullable: true })
  reason!: string | null;

  @ApiProperty()
  recordedAt!: string;
}

export class AdminRefundResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  refundReference!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ format: 'uuid' })
  paymentId!: string;

  @ApiProperty()
  originalPaymentReference!: string;

  @ApiProperty({ enum: PaymentProvider })
  provider!: PaymentProvider;

  @ApiProperty()
  amountPaise!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ enum: RefundStatus })
  status!: RefundStatus;

  @ApiProperty()
  reason!: string;

  @ApiPropertyOptional({ nullable: true })
  internalNote!: string | null;

  @ApiProperty({ format: 'uuid' })
  createdByUserId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  approvedByUserId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  approvalReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  approvedAt!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  rejectedByUserId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  rejectionReason!: string | null;

  @ApiPropertyOptional({ nullable: true })
  rejectedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  providerRefundRef!: string | null;

  @ApiProperty()
  retryCount!: number;

  @ApiPropertyOptional({ nullable: true })
  errorCode!: string | null;

  @ApiPropertyOptional({ nullable: true })
  safeFailureMessage!: string | null;

  @ApiPropertyOptional({ nullable: true })
  completedAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ type: [AdminRefundAttemptDto] })
  attempts!: AdminRefundAttemptDto[];

  @ApiProperty({ type: [AdminRefundStatusHistoryDto] })
  statusHistory!: AdminRefundStatusHistoryDto[];
}

export class AdminRefundListResponseDto {
  @ApiProperty({ type: [AdminRefundResponseDto] })
  items!: AdminRefundResponseDto[];

  @ApiProperty({
    example: { page: 1, limit: 20, total: 1, totalPages: 1 },
  })
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class CustomerRefundItemDto {
  @ApiProperty({ format: 'uuid' })
  refundId!: string;

  @ApiProperty()
  refundReference!: string;

  @ApiProperty()
  amountPaise!: number;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ enum: RefundStatus })
  status!: RefundStatus;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  requestedAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class CustomerOrderRefundsResponseDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ type: [CustomerRefundItemDto] })
  refunds!: CustomerRefundItemDto[];
}

export class RefundErrorDetailDto {
  @ApiProperty()
  field!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiPropertyOptional()
  availableAmountPaise?: number;
}

export class RefundErrorEnvelopeDto {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: [RefundErrorDetailDto] })
  details!: RefundErrorDetailDto[];

  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  timestamp!: string;
}
