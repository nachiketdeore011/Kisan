import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  AuthOtpPurpose,
  ConsentStatus,
  ConsentType,
  PreferredLanguage,
} from '../../../generated/prisma/client';

export class SendCustomerOtpDto {
  @IsString()
  @MinLength(10)
  @MaxLength(20)
  mobileNumber!: string;

  @IsOptional()
  @IsEnum(AuthOtpPurpose)
  purpose?: AuthOtpPurpose;
}

export class VerifyCustomerOtpDto {
  @IsUUID('4')
  challengeId!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(20)
  mobileNumber!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'OTP must be a 6-digit numeric code' })
  otp!: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @IsOptional()
  @IsEnum(PreferredLanguage)
  preferredLanguage?: PreferredLanguage;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  deviceInfo?: string;
}

export class RefreshTokenDto {
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(512)
  refreshToken?: string;

  @IsOptional()
  @IsString()
  @Matches(/^(customer|staff)$/, { message: 'scope must be customer or staff' })
  scope?: 'customer' | 'staff';
}

export class StaffLoginDto {
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  employeeRef?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  deviceInfo?: string;
}

export class SendGuestOrderOtpDto {
  @IsString()
  @MinLength(6)
  @MaxLength(40)
  orderNumber!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(20)
  mobileNumber!: string;
}

export class VerifyGuestOrderOtpDto {
  @IsUUID('4')
  challengeId!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(40)
  orderNumber!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(20)
  mobileNumber!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'OTP must be a 6-digit numeric code' })
  otp!: string;
}

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  @Length(2, 150)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @IsOptional()
  @IsEnum(PreferredLanguage)
  preferredLanguage?: PreferredLanguage;
}

export class CreateAddressDto {
  @IsString()
  @Length(1, 80)
  addressName!: string;

  @IsString()
  @Length(2, 150)
  recipientName!: string;

  @IsString()
  @MinLength(10)
  @MaxLength(20)
  recipientPhone!: string;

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

  @IsOptional()
  @IsString()
  @MaxLength(120)
  locality?: string;

  @IsString()
  @Length(2, 100)
  city!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  district?: string;

  @IsString()
  @Length(2, 100)
  state!: string;

  @IsString()
  @Matches(/^[1-9]\d{5}$/, { message: 'PIN code must be a valid 6-digit Indian postal code' })
  pinCode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  deliveryInstructions?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateAddressDto {
  @IsOptional()
  @IsString()
  @Length(1, 80)
  addressName?: string;

  @IsOptional()
  @IsString()
  @Length(2, 150)
  recipientName?: string;

  @IsOptional()
  @IsString()
  @MinLength(10)
  @MaxLength(20)
  recipientPhone?: string;

  @IsOptional()
  @IsString()
  @Length(3, 255)
  addressLine1?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  addressLine2?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  landmark?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  locality?: string;

  @IsOptional()
  @IsString()
  @Length(2, 100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  district?: string;

  @IsOptional()
  @IsString()
  @Length(2, 100)
  state?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[1-9]\d{5}$/, { message: 'PIN code must be a valid 6-digit Indian postal code' })
  pinCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  deliveryInstructions?: string;
}

export class UpdateConsentDto {
  @IsEnum(ConsentType)
  consentType!: ConsentType;

  @IsEnum(ConsentStatus)
  status!: ConsentStatus;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  policyVersion?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  source?: string;
}
