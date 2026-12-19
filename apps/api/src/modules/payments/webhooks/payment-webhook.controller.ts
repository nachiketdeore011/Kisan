import {
  Controller,
  HttpStatus,
  Param,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CorrelationId } from '../../../common/decorators/correlation-id.decorator';
import type { WebhookRequestWithRawBody } from '../../../common/middleware/webhook-raw-body.middleware';
import { AppException } from '../../../common/exceptions/app.exception';
import { WebhookAckResponseDto, WebhookErrorResponseDto } from './dto/webhook-contracts.dto';
import { PaymentWebhookProcessorService } from './payment-webhook-processor.service';
import { WebhookExceptionFilter } from './webhook-exception.filter';
import { WebhookRateLimitGuard } from './webhook-rate-limit.guard';

@ApiTags('Payment Webhooks')
@UseFilters(WebhookExceptionFilter)
@UseGuards(WebhookRateLimitGuard)
@Controller('webhooks/payments')
export class PaymentWebhookController {
  constructor(private readonly webhookProcessor: PaymentWebhookProcessorService) {}

  @Post(':provider')
  @ApiOperation({
    summary: 'Receive and authenticate provider payment webhooks',
    description:
      'Accepts direct signed webhook events from enabled providers using exact raw request body signature verification. Requires no customer Bearer auth. Mock provider schema is restricted to development and test environments.',
  })
  @ApiParam({
    name: 'provider',
    description: 'Registered and enabled provider identifier (e.g. mock, razorpay, cashfree)',
    example: 'mock',
  })
  @ApiHeader({
    name: 'X-Mock-Webhook-Timestamp',
    required: false,
    description: 'Unix timestamp in seconds (required by development mock webhook provider)',
  })
  @ApiHeader({
    name: 'X-Mock-Webhook-Signature',
    required: false,
    description:
      'sha256=<hex_digest> HMAC-SHA256 over <timestamp>.<raw_body> (development mock webhook provider)',
  })
  @ApiAcceptedResponse({
    description: 'Verified webhook event accepted and durably persisted',
    type: WebhookAckResponseDto,
  })
  @ApiOkResponse({
    description: 'Duplicate webhook event safely acknowledged without reprocessing',
    type: WebhookAckResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Malformed webhook payload',
    type: WebhookErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Invalid or missing webhook signature',
    type: WebhookErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Unknown or disabled webhook provider',
    type: WebhookErrorResponseDto,
  })
  @ApiPayloadTooLargeResponse({
    description: 'Webhook payload exceeds permitted size',
    type: WebhookErrorResponseDto,
  })
  @ApiUnsupportedMediaTypeResponse({
    description: 'Unsupported webhook Content-Type',
    type: WebhookErrorResponseDto,
  })
  @ApiServiceUnavailableResponse({
    description: 'Temporary persistence infrastructure failure',
    type: WebhookErrorResponseDto,
  })
  async receiveWebhook(
    @Param('provider') provider: string,
    @Req() req: WebhookRequestWithRawBody,
    @CorrelationId() correlationId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WebhookAckResponseDto> {
    if (!req.rawBody) {
      throw new AppException(
        'Webhook payload is invalid',
        HttpStatus.BAD_REQUEST,
        'WEBHOOK_PAYLOAD_INVALID',
      );
    }

    const result = await this.webhookProcessor.handleIncomingWebhook(
      provider,
      req.rawBody,
      req.headers,
      correlationId,
    );
    res.status(result.httpStatus);
    return result.body;
  }
}
