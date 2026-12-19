import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import { PaymentWebhookEventStatus } from '../../../../generated/prisma/client';

export class WebhookAckResponseDto {
  @ApiProperty({ example: true })
  received!: boolean;

  @ApiProperty({ example: false })
  duplicate!: boolean;

  @ApiProperty({ format: 'uuid' })
  eventId!: string;

  @ApiProperty({ enum: PaymentWebhookEventStatus, example: PaymentWebhookEventStatus.RECEIVED })
  status!: PaymentWebhookEventStatus;
}

export class WebhookErrorResponseDto {
  @ApiProperty({ example: 401 })
  statusCode!: number;

  @ApiProperty({ example: 'WEBHOOK_SIGNATURE_INVALID' })
  code!: string;

  @ApiProperty({ example: 'Webhook signature verification failed' })
  message!: string;
}

export class AdminWebhookEventResponseDto {
  @ApiProperty({ format: 'uuid' })
  eventId!: string;

  @ApiProperty({ example: 'mock' })
  provider!: string;

  @ApiProperty({ example: 'evt_mock_123456' })
  providerEventId!: string;

  @ApiProperty({ example: 'payment.succeeded' })
  eventType!: string;

  @ApiProperty({ enum: PaymentWebhookEventStatus })
  status!: PaymentWebhookEventStatus;

  @ApiProperty({ example: 0 })
  retryCount!: number;

  @ApiProperty()
  receivedAt!: string;

  @ApiPropertyOptional({ nullable: true })
  processedAt!: string | null;

  @ApiPropertyOptional({ nullable: true })
  errorCode!: string | null;
}

export class RetryWebhookEventDto {
  @ApiProperty({
    minLength: 10,
    maxLength: 500,
    example: 'Transient processing failure resolved; retrying verified event',
  })
  @IsString()
  @Length(10, 500)
  reason!: string;
}

export class RetryWebhookEventResponseDto {
  @ApiProperty({ format: 'uuid' })
  eventId!: string;

  @ApiProperty({ enum: PaymentWebhookEventStatus, example: PaymentWebhookEventStatus.RECEIVED })
  status!: PaymentWebhookEventStatus;

  @ApiProperty({ example: true })
  retryQueued!: boolean;
}
