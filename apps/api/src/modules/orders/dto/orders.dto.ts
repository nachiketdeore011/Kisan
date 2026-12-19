import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  FulfilmentType,
  OrderStatus,
  OrderType,
} from '../../../generated/prisma/client';

export class GuestShippingAddressDto {
  @IsString()
  @Length(2, 150)
  recipientName!: string;

  @IsString()
  @Length(10, 20)
  mobileNumber!: string;

  @IsString()
  @Length(3, 255)
  addressLine1!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  addressLine2?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  landmark?: string;

  @IsString()
  @Length(2, 100)
  city!: string;

  @IsString()
  @Length(2, 100)
  state!: string;

  @IsString()
  @Matches(/^[1-9]\d{5}$/, { message: 'PIN code must be a valid 6-digit Indian postal code' })
  pinCode!: string;
}

export class CheckoutValidateDto {
  @IsEnum(FulfilmentType)
  fulfilmentType!: FulfilmentType;

  @IsOptional()
  @IsUUID('4')
  shippingAddressId?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => GuestShippingAddressDto)
  shippingAddress?: GuestShippingAddressDto;

  @IsOptional()
  @IsUUID('4')
  pickupWarehouseId?: string;

  @IsOptional()
  @IsEnum(OrderType)
  orderType?: OrderType;

  @IsOptional()
  @IsDateString()
  targetSundayDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  deliverySlotRef?: string;
}

export class CreateCheckoutOrderDto extends CheckoutValidateDto {
  @IsString()
  @Length(8, 128)
  idempotencyKey!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  guestName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  guestMobileNumber?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  guestEmail?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  customerNote?: string;

  @IsOptional()
  @IsBoolean()
  initiatePayment?: boolean;
}

export class CancelOrderDto {
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class UpdateAdminOrderStatusDto {
  @IsEnum(OrderStatus)
  status!: OrderStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @IsOptional()
  @IsBoolean()
  isCustomerVisible?: boolean;
}

export class OrderListQueryDto {
  @IsOptional()
  @IsEnum(OrderStatus)
  orderStatus?: OrderStatus;

  @IsOptional()
  @IsEnum(OrderType)
  orderType?: OrderType;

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
