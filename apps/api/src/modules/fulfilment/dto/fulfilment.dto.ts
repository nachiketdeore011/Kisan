import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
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
  DeliveryAgentType,
  DeliveryAssignmentStatus,
  DeliveryAssignmentType,
  DeliveryFailureReason,
  DeliveryVerificationMethod,
  FulfilmentExecutionType,
  FulfilmentLifecycleStatus,
  ServiceabilityStatus,
} from '../../../generated/prisma/client';

export class FulfilmentErrorDetailDto {
  @ApiProperty()
  field!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;
}

export class FulfilmentErrorEnvelopeDto {
  @ApiProperty()
  statusCode!: number;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  message!: string;

  @ApiProperty({ type: [FulfilmentErrorDetailDto] })
  details!: FulfilmentErrorDetailDto[];

  @ApiProperty()
  requestId!: string;

  @ApiProperty()
  timestamp!: string;
}

export class CheckServiceabilityDto {
  @ApiProperty({ example: '422001' })
  @IsString()
  @Matches(/^[0-9]{6}$/)
  postalCode!: string;

  @ApiProperty({ enum: FulfilmentExecutionType })
  @IsEnum(FulfilmentExecutionType)
  fulfilmentType!: FulfilmentExecutionType;

  @ApiPropertyOptional({ example: '2026-12-20' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

export class ServiceabilityResponseDto {
  @ApiProperty()
  postalCode!: string;

  @ApiProperty({ enum: FulfilmentExecutionType })
  fulfilmentType!: FulfilmentExecutionType;

  @ApiProperty()
  serviceable!: boolean;

  @ApiProperty({ enum: ServiceabilityStatus })
  serviceabilityStatus!: ServiceabilityStatus;

  @ApiPropertyOptional()
  deliveryZone!: string | null;

  @ApiPropertyOptional()
  city!: string | null;

  @ApiPropertyOptional()
  state!: string | null;

  @ApiPropertyOptional()
  warehouseId!: string | null;

  @ApiPropertyOptional()
  distanceKm!: number | null;

  @ApiPropertyOptional()
  minOrderValuePaise!: number | null;

  @ApiPropertyOptional()
  reason!: string | null;
}

export class ListAvailableSlotsQueryDto {
  @ApiPropertyOptional({ example: '422001' })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{6}$/)
  postalCode?: string;

  @ApiPropertyOptional({ enum: FulfilmentExecutionType })
  @IsOptional()
  @IsEnum(FulfilmentExecutionType)
  fulfilmentType?: FulfilmentExecutionType;

  @ApiPropertyOptional({ example: '2026-12-20' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  warehouseId?: string;
}

export class AvailableSlotItemDto {
  @ApiProperty()
  slotId!: string;

  @ApiProperty({ enum: FulfilmentExecutionType })
  fulfilmentType!: FulfilmentExecutionType;

  @ApiProperty()
  warehouseId!: string;

  @ApiProperty()
  deliveryZone!: string;

  @ApiProperty()
  serviceAreaLabel!: string;

  @ApiPropertyOptional()
  slotName?: string;

  @ApiProperty()
  slotDate!: string;

  @ApiProperty()
  startTime!: string;

  @ApiProperty()
  endTime!: string;

  @ApiProperty()
  capacity!: number;

  @ApiProperty()
  bookedCapacity!: number;

  @ApiPropertyOptional()
  reservedCapacity?: number;

  @ApiProperty()
  remainingCapacity!: number;

  @ApiPropertyOptional()
  availableCapacity?: number;

  @ApiProperty()
  isSundayPreorderSlot!: boolean;
}

export class CalculateDeliveryChargeDto {
  @ApiProperty()
  @IsUUID()
  orderId!: string;

  @ApiProperty({ example: '422001' })
  @IsString()
  @Matches(/^[0-9]{6}$/)
  postalCode!: string;

  @ApiPropertyOptional({ enum: FulfilmentExecutionType })
  @IsOptional()
  @IsEnum(FulfilmentExecutionType)
  fulfilmentType?: FulfilmentExecutionType;
}

export class DeliveryChargeResponseDto {
  @ApiProperty()
  orderId!: string;

  @ApiProperty({ enum: FulfilmentExecutionType })
  fulfilmentType!: FulfilmentExecutionType;

  @ApiProperty()
  postalCode!: string;

  @ApiProperty()
  deliveryZone!: string;

  @ApiProperty()
  totalWeightGrams!: number;

  @ApiProperty()
  distanceKm!: number;

  @ApiProperty()
  deliveryChargePaise!: number;

  @ApiProperty()
  currency!: string;

  @ApiPropertyOptional()
  pricingRuleId!: string | null;

  @ApiProperty()
  breakdown!: Record<string, unknown>;
}

export class CreateOrderFulfilmentDto {
  @ApiProperty({ enum: FulfilmentExecutionType })
  @IsEnum(FulfilmentExecutionType)
  fulfilmentType!: FulfilmentExecutionType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  addressId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  pickupWarehouseId?: string;

  @ApiProperty()
  @IsUUID()
  slotId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  instructions?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  overrideSundayCutoff?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  overrideReason?: string;
}

export class CustomerRescheduleFulfilmentDto {
  @ApiProperty()
  @IsUUID()
  newSlotId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(400)
  reason!: string;
}

export class CustomerFulfilmentStatusHistoryItemDto {
  @ApiPropertyOptional({ enum: FulfilmentLifecycleStatus })
  previousStatus!: FulfilmentLifecycleStatus | null;

  @ApiProperty({ enum: FulfilmentLifecycleStatus })
  newStatus!: FulfilmentLifecycleStatus;

  @ApiPropertyOptional()
  reason!: string | null;

  @ApiProperty()
  recordedAt!: string;
}

export class CustomerFulfilmentResponseDto {
  @ApiProperty()
  fulfilmentId!: string;

  @ApiProperty()
  orderId!: string;

  @ApiProperty({ enum: FulfilmentExecutionType })
  fulfilmentType!: FulfilmentExecutionType;

  @ApiProperty({ enum: FulfilmentLifecycleStatus })
  status!: FulfilmentLifecycleStatus;

  @ApiPropertyOptional()
  scheduledDate!: string | null;

  @ApiPropertyOptional()
  scheduledStartAt!: string | null;

  @ApiPropertyOptional()
  scheduledEndAt!: string | null;

  @ApiPropertyOptional()
  slotSnapshot!: unknown;

  @ApiPropertyOptional()
  pickupLocationSnapshot!: unknown;

  @ApiPropertyOptional()
  deliveryAddressSummary!: unknown;

  @ApiPropertyOptional()
  deliveryInstructions!: string | null;

  @ApiProperty()
  deliveryChargePaise!: number;

  @ApiProperty()
  isSundayPreorder!: boolean;

  @ApiPropertyOptional()
  targetSundayDate!: string | null;

  @ApiProperty()
  rescheduleEligible!: boolean;

  @ApiProperty()
  rescheduleCount!: number;

  @ApiProperty()
  attemptCount!: number;

  @ApiProperty({ type: [CustomerFulfilmentStatusHistoryItemDto] })
  timeline!: CustomerFulfilmentStatusHistoryItemDto[];
}

export class DeliveryAssignmentItemDto {
  @ApiProperty()
  assignmentId!: string;

  @ApiProperty()
  fulfilmentId!: string;

  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: DeliveryAssignmentStatus })
  assignmentStatus!: DeliveryAssignmentStatus;

  @ApiProperty({ enum: FulfilmentLifecycleStatus })
  fulfilmentStatus!: FulfilmentLifecycleStatus;

  @ApiPropertyOptional()
  scheduledStartAt!: string | null;

  @ApiPropertyOptional()
  scheduledEndAt!: string | null;

  @ApiPropertyOptional()
  deliveryInstructions!: string | null;

  @ApiPropertyOptional()
  addressSnapshot!: unknown;
}

export class UpdateDeliveryAssignmentStatusDto {
  @ApiProperty({ enum: FulfilmentLifecycleStatus })
  @IsEnum(FulfilmentLifecycleStatus)
  status!: FulfilmentLifecycleStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  note?: string;
}

export class ListAdminFulfilmentsQueryDto {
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

  @ApiPropertyOptional({ enum: FulfilmentLifecycleStatus })
  @IsOptional()
  @IsEnum(FulfilmentLifecycleStatus)
  status?: FulfilmentLifecycleStatus;

  @ApiPropertyOptional({ example: '2026-12-20' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @ApiPropertyOptional({ enum: FulfilmentExecutionType })
  @IsOptional()
  @IsEnum(FulfilmentExecutionType)
  fulfilmentType?: FulfilmentExecutionType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  warehouseId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  deliveryZone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignedStaffUserId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  isSundayPreorder?: 'true' | 'false';
}

export class AdminFulfilmentSummaryDto {
  @ApiProperty()
  fulfilmentId!: string;

  @ApiProperty()
  orderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ enum: FulfilmentExecutionType })
  fulfilmentType!: FulfilmentExecutionType;

  @ApiProperty({ enum: FulfilmentLifecycleStatus })
  status!: FulfilmentLifecycleStatus;

  @ApiProperty()
  warehouseId!: string;

  @ApiPropertyOptional()
  scheduledDate!: string | null;

  @ApiProperty()
  deliveryChargePaise!: number;

  @ApiProperty()
  isSundayPreorder!: boolean;

  @ApiProperty()
  attemptCount!: number;

  @ApiProperty()
  rescheduleCount!: number;

  @ApiProperty()
  createdAt!: string;
}

export class AdminFulfilmentListResponseDto {
  @ApiProperty({ type: [AdminFulfilmentSummaryDto] })
  items!: AdminFulfilmentSummaryDto[];

  @ApiProperty()
  pagination!: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export class AdminFulfilmentDetailDto extends AdminFulfilmentSummaryDto {
  @ApiPropertyOptional()
  addressSnapshot!: unknown;

  @ApiPropertyOptional()
  pickupLocationSnapshot!: unknown;

  @ApiPropertyOptional()
  slotSnapshot!: unknown;

  @ApiPropertyOptional()
  pricingSnapshot!: unknown;

  @ApiPropertyOptional()
  deliveryInstructions!: string | null;

  @ApiPropertyOptional()
  targetSundayDate!: string | null;

  @ApiPropertyOptional()
  escalationSupportTicketId!: string | null;

  @ApiProperty()
  assignments!: Array<{
    assignmentId: string;
    agentId: string;
    assignedStaffUserId: string | null;
    assignmentType: DeliveryAssignmentType;
    status: DeliveryAssignmentStatus;
    assignmentReason: string;
    assignedAt: string;
  }>;

  @ApiProperty()
  attempts!: Array<{
    attemptId: string;
    attemptNumber: number;
    status: string;
    failureReason: DeliveryFailureReason | null;
    operationalNote: string | null;
    nextEligibleAction: string | null;
    attemptedAt: string;
  }>;

  @ApiProperty()
  statusHistory!: Array<{
    previousStatus: FulfilmentLifecycleStatus | null;
    newStatus: FulfilmentLifecycleStatus;
    actorType: string;
    actorUserId: string | null;
    reason: string | null;
    recordedAt: string;
  }>;
}

export class UpdateAdminFulfilmentDto {
  @ApiPropertyOptional({ enum: FulfilmentLifecycleStatus })
  @IsOptional()
  @IsEnum(FulfilmentLifecycleStatus)
  status?: FulfilmentLifecycleStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  warehouseId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  newSlotId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  instructions?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  deliveryChargeAdjustmentPaise?: number;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(400)
  reason!: string;
}

export class AssignDeliveryStaffDto {
  @ApiPropertyOptional({ enum: DeliveryAssignmentType, default: DeliveryAssignmentType.MANUAL })
  @IsOptional()
  @IsEnum(DeliveryAssignmentType)
  assignmentType?: DeliveryAssignmentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  agentId?: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(400)
  reason!: string;
}

export class RecordDeliveryFailureDto {
  @ApiProperty({ enum: DeliveryFailureReason })
  @IsEnum(DeliveryFailureReason)
  reason!: DeliveryFailureReason;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  note?: string;
}

export class VerifyFulfilmentDto {
  @ApiProperty({ enum: DeliveryVerificationMethod })
  @IsEnum(DeliveryVerificationMethod)
  verificationMethod!: DeliveryVerificationMethod;

  @ApiProperty()
  @IsString()
  @MinLength(4)
  @MaxLength(128)
  verificationCode!: string;
}

export class IssueFulfilmentVerificationDto {
  @ApiProperty({ enum: DeliveryVerificationMethod })
  @IsEnum(DeliveryVerificationMethod)
  verificationMethod!: DeliveryVerificationMethod;
}

export class DistanceBandInputDto {
  @ApiProperty()
  @IsNumber()
  @Min(0)
  upToKm!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  chargePaise!: number;
}

export class WeightBandInputDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  upToGrams!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  additionalChargePaise!: number;
}

export class CreateServiceabilityRuleDto {
  @ApiProperty({ example: '422001' })
  @IsString()
  @Matches(/^[0-9]{6}$/)
  postalCode!: string;

  @ApiProperty({ example: 'NASHIK_CENTRAL' })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  deliveryZone!: string;

  @ApiProperty({ example: 'Nashik' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  city!: string;

  @ApiProperty({ example: 'Maharashtra' })
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  state!: string;

  @ApiProperty()
  @IsUUID()
  warehouseId!: string;

  @ApiProperty({ enum: FulfilmentExecutionType, isArray: true })
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(FulfilmentExecutionType, { each: true })
  supportedFulfilmentTypes!: FulfilmentExecutionType[];

  @ApiPropertyOptional({ enum: ServiceabilityStatus, default: ServiceabilityStatus.SERVICEABLE })
  @IsOptional()
  @IsEnum(ServiceabilityStatus)
  serviceabilityStatus?: ServiceabilityStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  distanceKm?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  pricingRuleId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderValuePaise?: number | null;

  @ApiProperty()
  @IsDateString()
  effectiveFrom!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  blackoutDates?: string[];

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateServiceabilityRuleDto {
  @ApiPropertyOptional({ enum: FulfilmentExecutionType, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(FulfilmentExecutionType, { each: true })
  supportedFulfilmentTypes?: FulfilmentExecutionType[];

  @ApiPropertyOptional({ enum: ServiceabilityStatus })
  @IsOptional()
  @IsEnum(ServiceabilityStatus)
  serviceabilityStatus?: ServiceabilityStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  distanceKm?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  pricingRuleId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  minOrderValuePaise?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  blackoutDates?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateDeliverySlotDto {
  @ApiProperty({ enum: FulfilmentExecutionType })
  @IsEnum(FulfilmentExecutionType)
  fulfilmentType!: FulfilmentExecutionType;

  @ApiProperty()
  @IsUUID()
  warehouseId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  deliveryZone!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  serviceAreaLabel!: string;

  @ApiProperty({ example: '2026-12-20' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  slotDate!: string;

  @ApiProperty()
  @IsDateString()
  startTime!: string;

  @ApiProperty()
  @IsDateString()
  endTime!: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  capacity!: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isSundayPreorderSlot?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isBlackout?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  blackoutReason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  bookingCutoffAt?: string | null;
}

export class UpdateDeliverySlotDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isBlackout?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  blackoutReason?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  bookingCutoffAt?: string | null;
}

export class CreateDeliveryPricingRuleDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  ruleName!: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  deliveryZone!: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  baseChargePaise!: number;

  @ApiProperty()
  @IsNumber()
  @Min(0)
  baseDistanceKm!: number;

  @ApiProperty()
  @IsNumber()
  @Min(0.01)
  additionalDistanceKmStep!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  additionalDistanceChargePaise!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  baseWeightGrams!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  additionalWeightGramsStep!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  additionalWeightChargePaise!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  minChargePaise!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  maxChargePaise!: number;

  @ApiPropertyOptional({ type: [DistanceBandInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DistanceBandInputDto)
  distanceBands?: DistanceBandInputDto[];

  @ApiPropertyOptional({ type: [WeightBandInputDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WeightBandInputDto)
  weightBands?: WeightBandInputDto[];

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

export class UpdateDeliveryPricingRuleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  baseChargePaise?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  minChargePaise?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  maxChargePaise?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveTo?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateDeliveryAgentDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(64)
  agentCode!: string;

  @ApiProperty({ enum: DeliveryAgentType })
  @IsEnum(DeliveryAgentType)
  agentType!: DeliveryAgentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  staffUserId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  externalPartnerRef?: string;

  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  fullName!: string;

  @ApiProperty()
  @IsString()
  @MinLength(6)
  @MaxLength(20)
  contactPhone!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  supportedZones!: string[];

  @ApiProperty({ enum: FulfilmentExecutionType, isArray: true })
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(FulfilmentExecutionType, { each: true })
  supportedFulfilmentTypes!: FulfilmentExecutionType[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  warehouseId?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  @ApiPropertyOptional({ default: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxActiveAssignments?: number;
}

export class UpdateDeliveryAgentDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  supportedZones?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isAvailable?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxActiveAssignments?: number;
}

export class UpdateSundayPreorderConfigDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  sundayPreorderEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  preorderTimezone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  preorderCutoffWeekday?: number;

  @ApiPropertyOptional({ example: '18:00' })
  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/)
  preorderCutoffTime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(6)
  preorderPrepOffsetDays?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  sundayOperatingWindow?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxDeliveryAttempts?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowCustomerReschedule?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  reschedulePolicy?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  otpExpiryMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  maxOtpAttempts?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  qrExpiryMinutes?: number;
}
