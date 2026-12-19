import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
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
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  SupportChannel,
  SupportMessageSenderType,
  SupportMessageVisibility,
  SupportTicketPriority,
  SupportTicketStatus,
} from '../../../generated/prisma/client';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class InlineTicketAttachmentDto {
  @ApiProperty()
  @IsDefined()
  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @ApiProperty()
  @IsDefined()
  @IsString()
  @IsNotEmpty()
  mimeType!: string;

  @ApiProperty()
  @IsDefined()
  @IsString()
  @IsNotEmpty()
  base64Content!: string;
}

export class CreateSupportTicketDto {
  @ApiProperty({ minLength: 3, maxLength: 200 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(3, 200)
  subject!: string;

  @ApiProperty({ example: 'PRODUCT_QUALITY', maxLength: 64 })
  @IsDefined()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  category!: string;

  @ApiProperty({ minLength: 1, maxLength: 5000 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(1, 5000)
  description!: string;

  @ApiPropertyOptional({ enum: SupportTicketPriority })
  @IsOptional()
  @IsEnum(SupportTicketPriority)
  prioritySuggestion?: SupportTicketPriority;

  @ApiPropertyOptional({ enum: SupportChannel, default: SupportChannel.WEBSITE })
  @IsOptional()
  @IsEnum(SupportChannel)
  channel?: SupportChannel;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  orderId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  paymentId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  refundId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  invoiceId?: string;

  @ApiPropertyOptional({ type: [InlineTicketAttachmentDto], default: [] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InlineTicketAttachmentDto)
  attachments?: InlineTicketAttachmentDto[];
}

export class ListCustomerTicketsQueryDto {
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

  @ApiPropertyOptional({ enum: SupportTicketStatus })
  @IsOptional()
  @IsEnum(SupportTicketStatus)
  status?: SupportTicketStatus;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @MaxLength(64)
  category?: string;
}

export class ReplySupportTicketDto {
  @ApiProperty({ minLength: 1, maxLength: 5000 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(1, 5000)
  content!: string;

  @ApiPropertyOptional({
    description: 'Customers may send PUBLIC replies only; INTERNAL is rejected with 403',
  })
  @IsOptional()
  @IsString()
  visibility?: string;
}

export class UploadSupportAttachmentBodyDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  messageId?: string;
}

export class ReopenSupportTicketDto {
  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ListAdminTicketsQueryDto {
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

  @ApiPropertyOptional({ enum: SupportTicketStatus })
  @IsOptional()
  @IsEnum(SupportTicketStatus)
  status?: SupportTicketStatus;

  @ApiPropertyOptional({ enum: SupportTicketPriority })
  @IsOptional()
  @IsEnum(SupportTicketPriority)
  priority?: SupportTicketPriority;

  @ApiPropertyOptional({ maxLength: 64 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @MaxLength(64)
  category?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  assigneeId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  orderId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID('4')
  customerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  createdFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsISO8601()
  createdTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  overdue?: boolean;
}

export class AdminGetTicketQueryDto {
  @ApiPropertyOptional({
    description: 'Requires support.tickets.internal-notes when explicitly set to true',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  includeInternalNotes?: boolean;
}

export class AssignSupportTicketDto {
  @ApiProperty({ format: 'uuid' })
  @IsDefined()
  @IsUUID('4')
  assigneeId!: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class UpdateSupportTicketAdminDto {
  @ApiPropertyOptional({ enum: SupportTicketStatus })
  @IsOptional()
  @IsEnum(SupportTicketStatus)
  status?: SupportTicketStatus;

  @ApiPropertyOptional({ enum: SupportTicketPriority })
  @IsOptional()
  @IsEnum(SupportTicketPriority)
  priority?: SupportTicketPriority;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminReplySupportTicketDto {
  @ApiProperty({ minLength: 1, maxLength: 5000 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(1, 5000)
  content!: string;

  @ApiPropertyOptional({ enum: SupportMessageVisibility, default: SupportMessageVisibility.PUBLIC })
  @IsOptional()
  @IsEnum(SupportMessageVisibility)
  visibility?: SupportMessageVisibility;
}

export class AddInternalNoteDto {
  @ApiProperty({ minLength: 1, maxLength: 5000 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(1, 5000)
  content!: string;
}

export class ResolveSupportTicketDto {
  @ApiProperty({ minLength: 3, maxLength: 1000 })
  @IsDefined()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @Length(3, 1000)
  resolutionSummary!: string;
}

export class UpdateSupportConfigurationDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  enabledCategories?: string[];

  @ApiPropertyOptional({ enum: SupportTicketPriority })
  @IsOptional()
  @IsEnum(SupportTicketPriority)
  defaultPriority?: SupportTicketPriority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowCustomerPrioritySuggestion?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowReopenResolved?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowReopenClosed?: boolean;

  @ApiPropertyOptional({ minimum: 0, maximum: 90 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  reopenWindowDays?: number;

  @ApiPropertyOptional({ minimum: 1024, maximum: 26214400 })
  @IsOptional()
  @IsInt()
  @Min(1024)
  @Max(26214400)
  maxAttachmentSizeBytes?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 20 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  maxAttachmentsPerMessage?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedAttachmentMimeTypes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  slaTargets?: Record<string, unknown>;
}

export class CreateSupportTicketResponseDto {
  @ApiProperty({ format: 'uuid' })
  ticketId!: string;

  @ApiProperty()
  ticketNumber!: string;

  @ApiProperty({ enum: SupportTicketStatus })
  status!: SupportTicketStatus;

  @ApiProperty({ enum: SupportTicketPriority })
  priority!: SupportTicketPriority;

  @ApiProperty()
  createdAt!: string;
}

export class SupportAttachmentResponseDto {
  @ApiProperty({ format: 'uuid' })
  attachmentId!: string;

  @ApiProperty({ format: 'uuid' })
  messageId!: string;

  @ApiProperty()
  originalFileName!: string;

  @ApiProperty()
  mimeType!: string;

  @ApiProperty()
  fileSizeBytes!: number;

  @ApiProperty()
  sha256Checksum!: string;

  @ApiProperty()
  uploadedAt!: string;
}

export class SupportMessageResponseDto {
  @ApiProperty({ format: 'uuid' })
  messageId!: string;

  @ApiProperty({ enum: SupportMessageSenderType })
  senderType!: SupportMessageSenderType;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  senderUserId!: string | null;

  @ApiProperty()
  senderDisplayName!: string;

  @ApiProperty({ enum: SupportMessageVisibility })
  visibility!: SupportMessageVisibility;

  @ApiProperty()
  content!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ type: [SupportAttachmentResponseDto] })
  attachments!: SupportAttachmentResponseDto[];
}

export class CustomerSupportTicketSummaryDto {
  @ApiProperty({ format: 'uuid' })
  ticketId!: string;

  @ApiProperty()
  ticketNumber!: string;

  @ApiProperty()
  subject!: string;

  @ApiProperty()
  category!: string;

  @ApiProperty({ enum: SupportTicketPriority })
  priority!: SupportTicketPriority;

  @ApiProperty({ enum: SupportTicketStatus })
  status!: SupportTicketStatus;

  @ApiProperty({ enum: SupportChannel })
  channel!: SupportChannel;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  orderId!: string | null;

  @ApiProperty()
  lastActivityAt!: string;

  @ApiProperty()
  createdAt!: string;
}

export class CustomerSupportTicketDetailDto extends CustomerSupportTicketSummaryDto {
  @ApiPropertyOptional({ nullable: true })
  resolutionSummary!: string | null;

  @ApiPropertyOptional({ nullable: true })
  resolvedAt!: string | null;

  @ApiProperty({ type: [SupportMessageResponseDto] })
  messages!: SupportMessageResponseDto[];
}

export class CustomerSupportTicketListResponseDto {
  @ApiProperty({ type: [CustomerSupportTicketSummaryDto] })
  items!: CustomerSupportTicketSummaryDto[];

  @ApiProperty()
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class AdminSupportTicketSummaryDto extends CustomerSupportTicketSummaryDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  guestOrderId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  assignedStaffUserId!: string | null;

  @ApiProperty()
  isOverdue!: boolean;

  @ApiProperty()
  firstResponseOverdue!: boolean;

  @ApiProperty()
  resolutionOverdue!: boolean;

  @ApiProperty()
  isEscalated!: boolean;

  @ApiPropertyOptional({ nullable: true })
  slaFirstResponseTargetAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  slaResolutionTargetAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  firstResponseAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  resolvedAt!: string | null;
}

export class AdminSupportTicketDetailDto extends AdminSupportTicketSummaryDto {
  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  paymentId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  refundId!: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  invoiceId!: string | null;

  @ApiPropertyOptional({ nullable: true })
  resolutionSummary!: string | null;

  @ApiProperty({ type: [SupportMessageResponseDto] })
  messages!: SupportMessageResponseDto[];

  @ApiProperty({ type: [Object] })
  statusHistory!: Array<{
    previousStatus: SupportTicketStatus | null;
    newStatus: SupportTicketStatus;
    actorUserId: string | null;
    reason: string | null;
    recordedAt: string;
  }>;

  @ApiProperty({ type: [Object] })
  assignmentHistory!: Array<{
    previousAssigneeUserId: string | null;
    newAssigneeUserId: string | null;
    assignedByUserId: string | null;
    reason: string | null;
    recordedAt: string;
  }>;
}

export class AdminSupportTicketListResponseDto {
  @ApiProperty({ type: [AdminSupportTicketSummaryDto] })
  items!: AdminSupportTicketSummaryDto[];

  @ApiProperty()
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class SupportSlaDashboardResponseDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty()
  generatedAtUtc!: string;

  @ApiProperty()
  generatedAtIst!: string;

  @ApiProperty()
  totalTickets!: number;

  @ApiProperty()
  openCount!: number;

  @ApiProperty()
  overdueCount!: number;

  @ApiProperty()
  firstResponseOverdueCount!: number;

  @ApiProperty()
  resolutionOverdueCount!: number;

  @ApiPropertyOptional({ nullable: true })
  averageFirstResponseMinutes!: number | null;

  @ApiPropertyOptional({ nullable: true })
  averageResolutionMinutes!: number | null;

  @ApiProperty({ type: [Object] })
  overdueTickets!: Array<{
    ticketId: string;
    ticketNumber: string;
    priority: SupportTicketPriority;
    status: SupportTicketStatus;
    category: string;
    assignedStaffUserId: string | null;
    firstResponseOverdue: boolean;
    resolutionOverdue: boolean;
    slaFirstResponseTargetAt: string | null;
    slaResolutionTargetAt: string | null;
  }>;
}

export class SupportErrorDetailDto {
  @ApiProperty()
  field!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export class SupportErrorEnvelopeDto {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: [SupportErrorDetailDto] })
  details!: SupportErrorDetailDto[];

  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  timestamp!: string;
}
