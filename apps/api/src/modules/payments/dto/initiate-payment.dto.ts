import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { PaymentMethod, PaymentProvider } from '../../../generated/prisma/client';

export class InitiatePaymentDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Identifier of the customer order in PENDING_PAYMENT state',
  })
  @IsUUID('4')
  orderId!: string;

  @ApiPropertyOptional({
    enum: PaymentProvider,
    description:
      'Target payment provider (defaults to configured PAYMENT_PROVIDER; MOCK allowed only outside production)',
  })
  @IsOptional()
  @IsEnum(PaymentProvider)
  provider?: PaymentProvider;

  @ApiPropertyOptional({
    enum: PaymentMethod,
    description: 'Online payment method selected by customer',
  })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;
}
