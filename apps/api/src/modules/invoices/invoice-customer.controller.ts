import {
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiSecurity,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { CustomerInvoiceResponseDto, InvoiceErrorEnvelopeDto } from './dto/invoice.dto';
import { InvoiceExceptionFilter } from './invoice-exception.filter';
import { InvoiceService } from './invoice.service';

@ApiTags('Customer Invoices')
@ApiBearerAuth('bearer')
@ApiSecurity('guest-order-token')
@UseFilters(InvoiceExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('orders')
export class InvoiceCustomerController {
  constructor(private readonly invoiceService: InvoiceService) {}

  @Get(':orderId/invoice')
  @ApiOperation({
    summary: 'Retrieve customer-safe GST invoice details for an owned order',
  })
  @ApiHeader({
    name: 'x-guest-order-token',
    required: false,
    description: 'Signed guest-order verification token for verified guest orders',
  })
  @ApiOkResponse({ type: CustomerInvoiceResponseDto })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: InvoiceErrorEnvelopeDto })
  getOrderInvoice(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ): Promise<CustomerInvoiceResponseDto> {
    return this.invoiceService.getCustomerOrderInvoice(actor, orderId);
  }

  @Get(':orderId/invoice/download')
  @ApiOperation({
    summary: 'Download verified GST invoice PDF for an owned order',
  })
  @ApiHeader({
    name: 'x-guest-order-token',
    required: false,
    description: 'Signed guest-order verification token for verified guest orders',
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'Verified invoice PDF stream' })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiServiceUnavailableResponse({ type: InvoiceErrorEnvelopeDto })
  async downloadOrderInvoice(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @CorrelationId() correlationId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.invoiceService.downloadCustomerOrderInvoicePdf(
      actor,
      orderId,
      correlationId,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(HttpStatus.OK).send(file.buffer);
  }
}
