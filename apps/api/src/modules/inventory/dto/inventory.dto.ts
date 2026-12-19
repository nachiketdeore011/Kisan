import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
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
  BatchInspectionStatus,
  InventoryAlertStatus,
  InventoryBatchStatus,
  InventoryInspectionType,
  PurchaseReceiptStatus,
  StockMovementType,
} from '../../../generated/prisma/client';

export class CreateReceiptItemInputDto {
  @IsUUID('4')
  productVariantId!: string;

  @IsInt()
  @Min(1)
  quantityExpected!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  quantityReceived?: number;

  @IsInt()
  @Min(0)
  unitPurchaseCostPaise!: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  batchNumber?: string;

  @IsOptional()
  @IsDateString()
  manufacturingDate?: string;

  @IsOptional()
  @IsDateString()
  expiryDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CreatePurchaseReceiptDto {
  @IsUUID('4')
  supplierId!: string;

  @IsUUID('4')
  warehouseId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  supplierInvoiceNumber?: string;

  @IsOptional()
  @IsDateString()
  expectedArrivalDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateReceiptItemInputDto)
  items!: CreateReceiptItemInputDto[];
}

export class SubmitReceiptItemReceivedDto {
  @IsUUID('4')
  receiptItemId!: string;

  @IsInt()
  @Min(0)
  quantityReceived!: number;

  @IsString()
  @Length(2, 80)
  batchNumber!: string;

  @IsOptional()
  @IsUUID('4')
  warehouseLocationId?: string;

  @IsOptional()
  @IsDateString()
  manufacturingDate?: string;

  @IsOptional()
  @IsDateString()
  expiryDate?: string;
}

export class SubmitPurchaseReceiptDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => SubmitReceiptItemReceivedDto)
  items!: SubmitReceiptItemReceivedDto[];
}

export class InspectReceiptBatchDto {
  @IsUUID('4')
  inventoryBatchId!: string;

  @IsEnum(InventoryInspectionType)
  inspectionType!: InventoryInspectionType;

  @IsInt()
  @Min(0)
  acceptedQuantity!: number;

  @IsInt()
  @Min(0)
  rejectedQuantity!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  inspectionNotes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  rejectionReason?: string;
}

export class InspectPurchaseReceiptDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InspectReceiptBatchDto)
  batches!: InspectReceiptBatchDto[];
}

export class BatchStatusReasonDto {
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class StockAdjustmentDto {
  @IsUUID('4')
  inventoryBatchId!: string;

  @IsInt()
  quantityChange!: number;

  @IsEnum(StockMovementType)
  movementType!: StockMovementType;

  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class StockTransferDto {
  @IsUUID('4')
  sourceBatchId!: string;

  @IsUUID('4')
  destinationWarehouseId!: string;

  @IsInt()
  @Min(1)
  quantity!: number;

  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class InventoryReceiptQueryDto {
  @IsOptional()
  @IsEnum(PurchaseReceiptStatus)
  status?: PurchaseReceiptStatus;

  @IsOptional()
  @IsUUID('4')
  warehouseId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class InventoryBatchQueryDto {
  @IsOptional()
  @IsUUID('4')
  productVariantId?: string;

  @IsOptional()
  @IsUUID('4')
  warehouseId?: string;

  @IsOptional()
  @IsEnum(InventoryBatchStatus)
  batchStatus?: InventoryBatchStatus;

  @IsOptional()
  @IsEnum(BatchInspectionStatus)
  inspectionStatus?: BatchInspectionStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class InventoryBalanceQueryDto {
  @IsOptional()
  @IsUUID('4')
  productVariantId?: string;

  @IsOptional()
  @IsUUID('4')
  warehouseId?: string;
}

export class InventoryMovementQueryDto {
  @IsOptional()
  @IsUUID('4')
  productVariantId?: string;

  @IsOptional()
  @IsUUID('4')
  warehouseId?: string;

  @IsOptional()
  @IsUUID('4')
  inventoryBatchId?: string;

  @IsOptional()
  @IsEnum(StockMovementType)
  movementType?: StockMovementType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class InventoryAlertQueryDto {
  @IsOptional()
  @IsEnum(InventoryAlertStatus)
  status?: InventoryAlertStatus;

  @IsOptional()
  @IsUUID('4')
  productVariantId?: string;
}
