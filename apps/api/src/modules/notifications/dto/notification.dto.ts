import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDefined,
  IsEnum,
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
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
} from '../../../generated/prisma/client';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class CustomerPreferencesQueryDto {
  @ApiPropertyOptional({
    description: 'Checked strictly by backend ownership policy; non-matching values return 404.',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  customerId?: string;
}

export class UpdateCustomerPreferencesDto {
  @ApiPropertyOptional({
    description: 'Checked strictly by backend ownership policy; non-matching values return 403.',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  transactionalInAppEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  transactionalSmsEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  transactionalEmailEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  transactionalWhatsappEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  marketingConsentGranted?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  marketingSmsEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  marketingEmailEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  marketingWhatsappEnabled?: boolean;

  @ApiPropertyOptional({ example: 'CUSTOMER_PREFERENCE_CENTER', maxLength: 80 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(80)
  consentSource?: string;
}

export class ListCustomerNotificationsQueryDto {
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

  @ApiPropertyOptional({ enum: NotificationChannel })
  @IsOptional()
  @IsEnum(NotificationChannel)
  channel?: NotificationChannel;

  @ApiPropertyOptional({ enum: NotificationCategory })
  @IsOptional()
  @IsEnum(NotificationCategory)
  category?: NotificationCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  isRead?: boolean;

  @ApiPropertyOptional({ description: 'Rejected if targeting another customer (404).' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  customerId?: string;

  @ApiPropertyOptional({ description: 'Rejected if targeting another recipient (404).' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(64)
  recipientId?: string;
}

export class ListAdminNotificationsQueryDto {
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

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  customerId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  orderId?: string;

  @ApiPropertyOptional({ enum: NotificationChannel })
  @IsOptional()
  @IsEnum(NotificationChannel)
  channel?: NotificationChannel;

  @ApiPropertyOptional({ enum: NotificationCategory })
  @IsOptional()
  @IsEnum(NotificationCategory)
  category?: NotificationCategory;

  @ApiPropertyOptional({ enum: NotificationDeliveryStatus })
  @IsOptional()
  @IsEnum(NotificationDeliveryStatus)
  deliveryStatus?: NotificationDeliveryStatus;
}

export class RetryNotificationDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateNotificationTemplateDto {
  @ApiProperty({ maxLength: 80 })
  @IsDefined()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsNotEmpty()
  @Length(2, 80)
  code!: string;

  @ApiProperty({ maxLength: 150 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(2, 150)
  name!: string;

  @ApiProperty({ enum: NotificationChannel })
  @IsDefined()
  @IsEnum(NotificationChannel)
  channel!: NotificationChannel;

  @ApiProperty({ enum: NotificationCategory })
  @IsDefined()
  @IsEnum(NotificationCategory)
  category!: NotificationCategory;

  @ApiProperty({ maxLength: 200 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(2, 200)
  titleTemplate!: string;

  @ApiProperty()
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  bodyTemplate!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isSensitive?: boolean;
}

export class UpdateNotificationTemplateDto {
  @ApiPropertyOptional({ maxLength: 150 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(2, 150)
  name?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(2, 200)
  titleTemplate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  bodyTemplate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isSensitive?: boolean;
}

export class CustomerNotificationPreferencesResponseDto {
  @ApiProperty({ format: 'uuid' })
  customerId!: string;

  @ApiProperty()
  securityAlertsMandatory!: boolean;

  @ApiProperty()
  transactionalInAppEnabled!: boolean;

  @ApiProperty()
  transactionalSmsEnabled!: boolean;

  @ApiProperty()
  transactionalEmailEnabled!: boolean;

  @ApiProperty()
  transactionalWhatsappEnabled!: boolean;

  @ApiProperty()
  marketingConsentGranted!: boolean;

  @ApiProperty()
  marketingSmsEnabled!: boolean;

  @ApiProperty()
  marketingEmailEnabled!: boolean;

  @ApiProperty()
  marketingWhatsappEnabled!: boolean;

  @ApiPropertyOptional({ nullable: true })
  lastConsentSource!: string | null;

  @ApiPropertyOptional({ nullable: true })
  lastConsentUpdatedAt!: string | null;

  @ApiProperty()
  updatedAt!: string;
}

export class CustomerNotificationItemResponseDto {
  @ApiProperty({ format: 'uuid' })
  notificationId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  orderId!: string | null;

  @ApiProperty({ enum: NotificationChannel })
  channel!: NotificationChannel;

  @ApiProperty({ enum: NotificationCategory })
  category!: NotificationCategory;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ enum: NotificationDeliveryStatus })
  deliveryStatus!: NotificationDeliveryStatus;

  @ApiProperty()
  isRead!: boolean;

  @ApiPropertyOptional({ nullable: true })
  readAt!: string | null;

  @ApiProperty()
  createdAt!: string;
}

export class CustomerNotificationListResponseDto {
  @ApiProperty({ type: [CustomerNotificationItemResponseDto] })
  items!: CustomerNotificationItemResponseDto[];

  @ApiProperty()
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class MarkNotificationReadResponseDto {
  @ApiProperty({ format: 'uuid' })
  notificationId!: string;

  @ApiProperty()
  isRead!: boolean;

  @ApiProperty()
  readAt!: string;

  @ApiProperty({ enum: NotificationDeliveryStatus })
  deliveryStatus!: NotificationDeliveryStatus;
}

export class AdminNotificationSummaryResponseDto {
  @ApiProperty({ format: 'uuid' })
  notificationId!: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  orderId!: string | null;

  @ApiProperty({ enum: NotificationChannel })
  channel!: NotificationChannel;

  @ApiProperty({ enum: NotificationCategory })
  category!: NotificationCategory;

  @ApiProperty()
  recipientMasked!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  safeContentSummary!: string;

  @ApiProperty({ enum: NotificationDeliveryStatus })
  deliveryStatus!: NotificationDeliveryStatus;

  @ApiProperty()
  retryCount!: number;

  @ApiProperty()
  maxRetries!: number;

  @ApiPropertyOptional({ nullable: true })
  safeErrorCode!: string | null;

  @ApiPropertyOptional({ nullable: true })
  safeErrorMessage!: string | null;

  @ApiProperty()
  providerName!: string;

  @ApiPropertyOptional({ nullable: true })
  providerMessageRef!: string | null;

  @ApiPropertyOptional({ nullable: true })
  providerMetadataRedacted!: Record<string, unknown> | null;

  @ApiProperty()
  isRead!: boolean;

  @ApiProperty()
  createdAt!: string;

  @ApiPropertyOptional({ nullable: true })
  lastRetryRequestedAt!: string | null;
}

export class AdminNotificationDetailResponseDto extends AdminNotificationSummaryResponseDto {
  @ApiProperty({ type: [Object] })
  deliveryAttempts!: Array<{
    attemptNumber: number;
    status: NotificationDeliveryStatus;
    providerName: string;
    providerReference: string | null;
    safeErrorCode: string | null;
    safeErrorMessage: string | null;
    attemptedAt: string;
  }>;
}

export class AdminNotificationListResponseDto {
  @ApiProperty({ type: [AdminNotificationSummaryResponseDto] })
  items!: AdminNotificationSummaryResponseDto[];

  @ApiProperty()
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class RetryNotificationResponseDto {
  @ApiProperty({ format: 'uuid' })
  notificationId!: string;

  @ApiProperty({ enum: NotificationDeliveryStatus })
  deliveryStatus!: NotificationDeliveryStatus;

  @ApiProperty()
  retryCount!: number;

  @ApiProperty()
  retryQueued!: boolean;
}

export class NotificationTemplateResponseDto {
  @ApiProperty({ format: 'uuid' })
  templateId!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: NotificationChannel })
  channel!: NotificationChannel;

  @ApiProperty({ enum: NotificationCategory })
  category!: NotificationCategory;

  @ApiProperty()
  titleTemplate!: string;

  @ApiProperty()
  bodyTemplate!: string;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  isSensitive!: boolean;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty()
  updatedAt!: string;
}

export class NotificationErrorDetailDto {
  @ApiProperty()
  field!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export class NotificationErrorEnvelopeDto {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: [NotificationErrorDetailDto] })
  details!: NotificationErrorDetailDto[];

  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  timestamp!: string;
}
