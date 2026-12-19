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
  ApiForbiddenResponse,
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
import { CreditNoteExceptionFilter } from './credit-note-exception.filter';
import { CreditNoteService } from './credit-note.service';
import {
  CreditNoteErrorEnvelopeDto,
  CustomerOrderCreditNotesResponseDto,
} from './dto/credit-note.dto';

@ApiTags('Customer Credit Notes')
@ApiBearerAuth('bearer')
@ApiSecurity('guest-order-token')
@UseFilters(CreditNoteExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('orders')
export class CreditNoteCustomerController {
  constructor(private readonly creditNoteService: CreditNoteService) {}

  @Get(':orderId/credit-notes')
  @ApiOperation({
    summary: 'List issued customer-accessible credit notes for an owned order',
  })
  @ApiHeader({
    name: 'x-guest-order-token',
    required: false,
    description: 'Signed guest-order verification token for verified guest orders',
  })
  @ApiOkResponse({ type: CustomerOrderCreditNotesResponseDto })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication / guest verification (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED, GUEST_ORDER_VERIFICATION_REQUIRED, GUEST_ORDER_VERIFICATION_INVALID)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description: 'Staff accounts cannot access customer endpoints (CREDIT_NOTE_PERMISSION_DENIED)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Order not found or belongs to another customer (CREDIT_NOTE_ORDER_NOT_FOUND)',
    type: CreditNoteErrorEnvelopeDto,
  })
  getOrderCreditNotes(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
  ): Promise<CustomerOrderCreditNotesResponseDto> {
    return this.creditNoteService.getCustomerOrderCreditNotes(actor, orderId);
  }

  @Get(':orderId/credit-notes/:creditNoteId/download')
  @ApiOperation({
    summary: 'Download verified credit note PDF for an owned order',
  })
  @ApiHeader({
    name: 'x-guest-order-token',
    required: false,
    description: 'Signed guest-order verification token for verified guest orders',
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'Verified credit note PDF stream' })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiNotFoundResponse({
    description: 'Credit note or order not accessible (CREDIT_NOTE_NOT_FOUND)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiServiceUnavailableResponse({ type: CreditNoteErrorEnvelopeDto })
  async downloadOrderCreditNote(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @Param('creditNoteId', new ParseUUIDPipe({ version: '4' })) creditNoteId: string,
    @CorrelationId() correlationId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.creditNoteService.downloadCustomerCreditNotePdf(
      actor,
      orderId,
      creditNoteId,
      correlationId,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(HttpStatus.OK).send(file.buffer);
  }
}
