import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../../common/auth/actor-context';
import { CorrelationId } from '../../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../../common/guards/actor-context.guard';
import {
  AdminWebhookEventResponseDto,
  RetryWebhookEventDto,
  RetryWebhookEventResponseDto,
} from './dto/webhook-contracts.dto';
import { PaymentWebhookProcessorService } from './payment-webhook-processor.service';

@ApiTags('Admin Payment Webhooks')
@ApiBearerAuth('bearer')
@UseGuards(ActorContextGuard)
@Controller('admin/payment-webhook-events')
export class PaymentWebhookAdminController {
  constructor(private readonly webhookProcessor: PaymentWebhookProcessorService) {}

  @Get(':eventId')
  @ApiOperation({
    summary: 'Inspect a sanitized payment webhook event (payments.webhooks.read)',
    description:
      'Returns non-sensitive operational status for an internal webhook event. Returns 404 when the event does not exist or caller lacks permission.',
  })
  @ApiOkResponse({ type: AdminWebhookEventResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiNotFoundResponse({ description: 'Event not found or access denied' })
  getEventDetails(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('eventId', new ParseUUIDPipe({ version: '4' })) eventId: string,
  ): Promise<AdminWebhookEventResponseDto> {
    return this.webhookProcessor.getAdminEventDetails(actor, eventId);
  }

  @Post(':eventId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Manually enqueue retry for an eligible FAILED verified webhook event',
    description:
      'Requires payments.webhooks.retry permission. Rejects already processed, unverified, or retry-exhausted events with 409.',
  })
  @ApiAcceptedResponse({ type: RetryWebhookEventResponseDto })
  @ApiUnauthorizedResponse({ description: 'Authentication required' })
  @ApiForbiddenResponse({ description: 'Required permission payments.webhooks.retry missing' })
  @ApiNotFoundResponse({ description: 'Webhook event not found' })
  @ApiConflictResponse({ description: 'Webhook event is not eligible for retry' })
  retryFailedEvent(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('eventId', new ParseUUIDPipe({ version: '4' })) eventId: string,
    @Body() dto: RetryWebhookEventDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<RetryWebhookEventResponseDto> {
    return this.webhookProcessor.requestManualRetry(actor, eventId, dto, correlationId);
  }
}
