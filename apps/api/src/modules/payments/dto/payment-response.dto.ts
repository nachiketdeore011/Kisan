import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PaymentAttemptStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  PaymentStatusChangeSource,
} from '../../../generated/prisma/client';

export class CustomerPaymentAttemptDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 1 })
  attemptNumber!: number;

  @ApiProperty({ enum: PaymentProvider })
  provider!: PaymentProvider;

  @ApiProperty({ enum: PaymentAttemptStatus })
  attemptStatus!: PaymentAttemptStatus;

  @ApiProperty({ example: 125050 })
  requestedAmountPaise!: number;

  @ApiProperty({ example: 'INR' })
  currency!: string;

  @ApiPropertyOptional({ nullable: true })
  safeFailureMessage!: string | null;

  @ApiProperty()
  startedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  completedAt!: string | null;
}

export class CustomerPaymentStatusHistoryDto {
  @ApiPropertyOptional({ enum: PaymentStatus, nullable: true })
  previousStatus!: PaymentStatus | null;

  @ApiProperty({ enum: PaymentStatus })
  newStatus!: PaymentStatus;

  @ApiProperty({ enum: PaymentStatusChangeSource })
  changeSource!: PaymentStatusChangeSource;

  @ApiPropertyOptional({ nullable: true })
  reason!: string | null;

  @ApiProperty()
  recordedAt!: string;
}

export class PaymentSummaryBaseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'PAY-9A1F4B2C8D7E1023' })
  paymentReference!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ enum: PaymentProvider })
  provider!: PaymentProvider;

  @ApiPropertyOptional({ enum: PaymentMethod, nullable: true })
  paymentMethod!: PaymentMethod | null;

  @ApiProperty({ enum: PaymentStatus })
  status!: PaymentStatus;

  @ApiProperty({ example: 'INR' })
  currency!: string;

  @ApiProperty({ example: 125050 })
  expectedAmountPaise!: number;

  @ApiProperty({ example: 0 })
  capturedAmountPaise!: number;

  @ApiProperty({ example: 0 })
  refundedAmountPaise!: number;

  @ApiPropertyOptional({ nullable: true })
  safeFailureMessage!: string | null;

  @ApiPropertyOptional({ nullable: true })
  completedAt!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;

  @ApiProperty({ type: [CustomerPaymentStatusHistoryDto] })
  statusHistory!: CustomerPaymentStatusHistoryDto[];
}

export class PaymentStatusResponseDto extends PaymentSummaryBaseDto {
  @ApiProperty({ type: [CustomerPaymentAttemptDto] })
  attempts!: CustomerPaymentAttemptDto[];
}

export class PrivilegedPaymentAttemptDto extends CustomerPaymentAttemptDto {
  @ApiPropertyOptional({ nullable: true })
  providerOrderRef!: string | null;

  @ApiPropertyOptional({ nullable: true })
  providerPaymentRef!: string | null;

  @ApiPropertyOptional({ nullable: true })
  failureCode!: string | null;

  @ApiPropertyOptional({ nullable: true })
  safeMetadata!: unknown;
}

export class PrivilegedPaymentDetailResponseDto extends PaymentSummaryBaseDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  gatewayOrderRef!: string | null;

  @ApiPropertyOptional({ nullable: true })
  gatewayPaymentRef!: string | null;

  @ApiPropertyOptional({ nullable: true })
  failureCode!: string | null;

  @ApiPropertyOptional({ nullable: true })
  safeMetadata!: unknown;

  @ApiProperty({ type: [PrivilegedPaymentAttemptDto] })
  attempts!: PrivilegedPaymentAttemptDto[];
}
