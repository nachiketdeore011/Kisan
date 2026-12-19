import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseFilters,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AppConfig } from '../../config/app.config';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { NOTIFICATION_ERROR_CODES, NotificationException } from './notification-errors';
import { NotificationExceptionFilter } from './notification-exception.filter';
import { NotificationService } from './notification.service';

export interface NotificationDeliveryCallbackBody {
  providerMessageRef: string;
  status: 'SENT' | 'DELIVERED' | 'FAILED';
  safeErrorCode?: string;
  safeErrorMessage?: string;
  providerEventId?: string;
  occurredAt?: string;
}

@ApiTags('Notification Webhooks')
@UseFilters(NotificationExceptionFilter)
@Controller('webhooks/notifications')
export class NotificationWebhookController {
  constructor(
    private readonly notificationService: NotificationService,
    private readonly configService: ConfigService,
  ) {}

  @Post(':provider')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Receive authenticated delivery receipt callbacks from Email/SMS/WhatsApp providers',
  })
  async handleDeliveryCallback(
    @Param('provider') provider: string,
    @Body() body: NotificationDeliveryCallbackBody,
    @Headers('x-notification-signature') signature: string | undefined,
    @Headers('x-notification-timestamp') timestampHeader: string | undefined,
    @CorrelationId() correlationId: string | undefined,
  ) {
    this.verifyWebhookSignature(body, signature, timestampHeader);

    if (
      !body ||
      typeof body.providerMessageRef !== 'string' ||
      !body.providerMessageRef.trim() ||
      !['SENT', 'DELIVERED', 'FAILED'].includes(body.status)
    ) {
      throw new NotificationException(
        HttpStatus.BAD_REQUEST,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_REQUEST_INVALID,
        'Invalid delivery callback payload',
      );
    }

    return this.notificationService.processDeliveryCallback({
      providerName: provider.trim().toUpperCase(),
      providerMessageRef: body.providerMessageRef.trim(),
      status: body.status,
      safeErrorCode: body.safeErrorCode?.slice(0, 80),
      safeErrorMessage: body.safeErrorMessage?.slice(0, 300),
      providerEventId: body.providerEventId?.slice(0, 128),
      correlationId,
    });
  }

  private verifyWebhookSignature(
    body: unknown,
    signature: string | undefined,
    timestampHeader: string | undefined,
  ): void {
    const appCfg = this.configService.get<AppConfig>('app');
    const secret =
      appCfg?.notifications?.webhookSecret ?? process.env.NOTIFICATION_WEBHOOK_SECRET;
    const toleranceSeconds = appCfg?.notifications?.webhookToleranceSeconds ?? 300;

    if (!secret || secret.length < 32) {
      throw new NotificationException(
        HttpStatus.UNAUTHORIZED,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_WEBHOOK_SIGNATURE_INVALID,
        'Notification webhook secret is not configured',
      );
    }

    if (!signature || !timestampHeader) {
      throw new NotificationException(
        HttpStatus.UNAUTHORIZED,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_WEBHOOK_SIGNATURE_INVALID,
        'Missing notification webhook signature or timestamp',
      );
    }

    const tsSeconds = Number(timestampHeader);
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(tsSeconds) || Math.abs(nowSeconds - tsSeconds) > toleranceSeconds) {
      throw new NotificationException(
        HttpStatus.UNAUTHORIZED,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_WEBHOOK_TIMESTAMP_EXPIRED,
        'Notification webhook timestamp is outside the allowed tolerance window',
      );
    }

    const payload = `${timestampHeader}.${JSON.stringify(body ?? {})}`;
    const expected = createHmac('sha256', secret).update(payload).digest('hex');
    const providedBuf = Buffer.from(signature.trim().toLowerCase(), 'utf8');
    const expectedBuf = Buffer.from(expected.toLowerCase(), 'utf8');

    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      throw new NotificationException(
        HttpStatus.UNAUTHORIZED,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_WEBHOOK_SIGNATURE_INVALID,
        'Notification webhook signature verification failed',
      );
    }
  }
}
