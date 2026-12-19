import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import {
  AdminInvoiceListResponseDto,
  AdminInvoiceResponseDto,
  GenerateInvoiceDto,
  GenerateInvoiceResponseDto,
  InvoiceErrorEnvelopeDto,
  ListInvoicesQueryDto,
  VoidInvoiceDto,
} from './dto/invoice.dto';
import { InvoiceExceptionFilter } from './invoice-exception.filter';
import { InvoiceService } from './invoice.service';

@ApiTags('Admin Invoices')
@ApiBearerAuth('bearer')
@UseFilters(InvoiceExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin')
export class InvoiceAdminController {
  constructor(private readonly invoiceService: InvoiceService) {}

  @Post('orders/:orderId/invoice/generate')
  @ApiOperation({
    summary:
      'Generate an immutable GST invoice for an eligible order (MAIN_ADMIN + invoices.generate)',
    description:
      'Validates payment capture, fulfilment milestone, active company tax profile, product HSN/GST classifications, and returns an existing invoice idempotently when already issued.',
  })
  @ApiCreatedResponse({ type: GenerateInvoiceResponseDto })
  @ApiOkResponse({
    description: 'Idempotent replay returning existing issued invoice',
    type: GenerateInvoiceResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Invalid order ID or request body (INVOICE_ORDER_ID_INVALID, INVOICE_REQUEST_INVALID)',
    type: InvoiceErrorEnvelopeDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Authentication required (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: InvoiceErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description:
      'Permission or MAIN_ADMIN required (INVOICE_PERMISSION_DENIED, INVOICE_MAIN_ADMIN_REQUIRED)',
    type: InvoiceErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Order not found (INVOICE_ORDER_NOT_FOUND)',
    type: InvoiceErrorEnvelopeDto,
  })
  @ApiConflictResponse({
    description: 'Eligibility, tax configuration, buyer, place of supply, or calculation failure',
    type: InvoiceErrorEnvelopeDto,
  })
  @ApiInternalServerErrorResponse({ type: InvoiceErrorEnvelopeDto })
  async generateInvoice(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @Body() dto: GenerateInvoiceDto,
    @CorrelationId() correlationId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<GenerateInvoiceResponseDto> {
    const result = await this.invoiceService.generateInvoiceForOrder(
      actor,
      orderId,
      dto,
      correlationId,
    );
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.response;
  }

  @Post('invoices/:invoiceId/document/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Retry PDF generation for an already issued invoice without allocating a new number (MAIN_ADMIN)',
  })
  @ApiOkResponse({ type: GenerateInvoiceResponseDto })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiServiceUnavailableResponse({ type: InvoiceErrorEnvelopeDto })
  retryDocumentGeneration(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('invoiceId', new ParseUUIDPipe({ version: '4' })) invoiceId: string,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<GenerateInvoiceResponseDto> {
    return this.invoiceService.retryInvoiceDocumentGeneration(actor, invoiceId, correlationId);
  }

  @Post('invoices/:invoiceId/void')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Void an issued invoice while preserving immutable history (MAIN_ADMIN)',
  })
  @ApiOkResponse({ type: AdminInvoiceResponseDto })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: InvoiceErrorEnvelopeDto })
  voidInvoice(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('invoiceId', new ParseUUIDPipe({ version: '4' })) invoiceId: string,
    @Body() dto: VoidInvoiceDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<AdminInvoiceResponseDto> {
    return this.invoiceService.voidInvoice(actor, invoiceId, dto, correlationId);
  }

  @Get('invoices/:invoiceId')
  @ApiOperation({
    summary: 'Retrieve invoice details, line snapshots, and document metadata (invoices.read)',
  })
  @ApiOkResponse({ type: AdminInvoiceResponseDto })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: InvoiceErrorEnvelopeDto })
  getInvoiceById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('invoiceId', new ParseUUIDPipe({ version: '4' })) invoiceId: string,
  ): Promise<AdminInvoiceResponseDto> {
    return this.invoiceService.getAdminInvoiceById(actor, invoiceId);
  }

  @Get('invoices')
  @ApiOperation({
    summary:
      'List administrative invoices with database-level filtering and pagination (invoices.read)',
  })
  @ApiOkResponse({ type: AdminInvoiceListResponseDto })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  listInvoices(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListInvoicesQueryDto,
  ): Promise<AdminInvoiceListResponseDto> {
    return this.invoiceService.listAdminInvoices(actor, query);
  }

  @Get('invoices/:invoiceId/download')
  @ApiOperation({
    summary: 'Download verified invoice PDF from private object storage (invoices.read)',
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'Verified invoice PDF stream' })
  @ApiBadRequestResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: InvoiceErrorEnvelopeDto })
  @ApiServiceUnavailableResponse({ type: InvoiceErrorEnvelopeDto })
  async downloadInvoicePdf(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('invoiceId', new ParseUUIDPipe({ version: '4' })) invoiceId: string,
    @CorrelationId() correlationId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.invoiceService.downloadAdminInvoicePdf(actor, invoiceId, correlationId);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(HttpStatus.OK).send(file.buffer);
  }
}
