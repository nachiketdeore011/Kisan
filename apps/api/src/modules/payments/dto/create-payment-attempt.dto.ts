import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreatePaymentAttemptDto {
  @ApiPropertyOptional({
    maxLength: 128,
    description: 'Optional gateway order reference assigned for this attempt',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  providerOrderRef?: string;
}
