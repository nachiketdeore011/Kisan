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
  ApiAcceptedResponse,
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
import { CreditNoteExceptionFilter } from './credit-note-exception.filter';
import { CreditNoteService } from './credit-note.service';
import {
  AdminCreditNoteListResponseDto,
  AdminCreditNoteResponseDto,
  ApproveCreditNoteDto,
  ApproveCreditNoteResponseDto,
  CreditNoteErrorEnvelopeDto,
  IssueCreditNoteResponseDto,
  ListCreditNotesQueryDto,
  PrepareCreditNoteDto,
  PrepareCreditNoteResponseDto,
  RejectCreditNoteDto,
  RejectCreditNoteResponseDto,
} from './dto/credit-note.dto';

@ApiTags('Admin Credit Notes')
@ApiBearerAuth('bearer')
@UseFilters(CreditNoteExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin')
export class CreditNoteAdminController {
  constructor(private readonly creditNoteService: CreditNoteService) {}

  @Post('refunds/:refundId/credit-note/prepare')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Prepare a credit note draft from a succeeded refund and issued invoice (credit-notes.create)',
    description:
      'Validates allocations against original invoice lines and processed refund amounts, recalculating all GST adjustments server-side.',
  })
  @ApiCreatedResponse({ type: PrepareCreditNoteResponseDto })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description:
      'Missing credit-notes.create permission or non-staff caller (CREDIT_NOTE_PERMISSION_DENIED)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description:
      'Refund or original invoice not found (CREDIT_NOTE_REFUND_NOT_FOUND, CREDIT_NOTE_INVOICE_NOT_FOUND)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiConflictResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiInternalServerErrorResponse({ type: CreditNoteErrorEnvelopeDto })
  prepareCreditNote(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('refundId', new ParseUUIDPipe({ version: '4' })) refundId: string,
    @Body() dto: PrepareCreditNoteDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<PrepareCreditNoteResponseDto> {
    return this.creditNoteService.prepareCreditNote(actor, refundId, dto, correlationId);
  }

  @Post('credit-notes/:creditNoteId/approve')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Approve a pending credit note draft (MAIN_ADMIN + credit-notes.approve)',
  })
  @ApiAcceptedResponse({ type: ApproveCreditNoteResponseDto })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiForbiddenResponse({
    description:
      'Requires MAIN_ADMIN role and credit-notes.approve permission (CREDIT_NOTE_MAIN_ADMIN_REQUIRED, CREDIT_NOTE_PERMISSION_DENIED)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiConflictResponse({ type: CreditNoteErrorEnvelopeDto })
  approveCreditNote(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('creditNoteId', new ParseUUIDPipe({ version: '4' })) creditNoteId: string,
    @Body() dto: ApproveCreditNoteDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<ApproveCreditNoteResponseDto> {
    return this.creditNoteService.approveCreditNote(actor, creditNoteId, dto, correlationId);
  }

  @Post('credit-notes/:creditNoteId/reject')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reject a pending credit note draft (MAIN_ADMIN + credit-notes.approve)',
  })
  @ApiOkResponse({ type: RejectCreditNoteResponseDto })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiForbiddenResponse({
    description:
      'Requires MAIN_ADMIN role and credit-notes.approve permission (CREDIT_NOTE_MAIN_ADMIN_REQUIRED, CREDIT_NOTE_PERMISSION_DENIED)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiConflictResponse({ type: CreditNoteErrorEnvelopeDto })
  rejectCreditNote(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('creditNoteId', new ParseUUIDPipe({ version: '4' })) creditNoteId: string,
    @Body() dto: RejectCreditNoteDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<RejectCreditNoteResponseDto> {
    return this.creditNoteService.rejectCreditNote(actor, creditNoteId, dto, correlationId);
  }

  @Post('credit-notes/:creditNoteId/issue')
  @ApiOperation({
    summary:
      'Issue an approved credit note idempotently and generate its PDF (MAIN_ADMIN + credit-notes.issue)',
  })
  @ApiCreatedResponse({ type: IssueCreditNoteResponseDto })
  @ApiOkResponse({
    description: 'Idempotent replay returning already-issued credit note',
    type: IssueCreditNoteResponseDto,
  })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiForbiddenResponse({
    description:
      'Requires MAIN_ADMIN role and credit-notes.issue permission (CREDIT_NOTE_MAIN_ADMIN_REQUIRED, CREDIT_NOTE_PERMISSION_DENIED)',
    type: CreditNoteErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiConflictResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiInternalServerErrorResponse({ type: CreditNoteErrorEnvelopeDto })
  async issueCreditNote(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('creditNoteId', new ParseUUIDPipe({ version: '4' })) creditNoteId: string,
    @CorrelationId() correlationId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<IssueCreditNoteResponseDto> {
    const result = await this.creditNoteService.issueCreditNote(actor, creditNoteId, correlationId);
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.response;
  }

  @Post('credit-notes/:creditNoteId/document/retry')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Retry PDF generation for an issued credit note without changing its number (MAIN_ADMIN + credit-notes.issue)',
  })
  @ApiOkResponse({ type: IssueCreditNoteResponseDto })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiServiceUnavailableResponse({ type: CreditNoteErrorEnvelopeDto })
  retryDocument(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('creditNoteId', new ParseUUIDPipe({ version: '4' })) creditNoteId: string,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<IssueCreditNoteResponseDto> {
    return this.creditNoteService.retryCreditNoteDocumentGeneration(
      actor,
      creditNoteId,
      correlationId,
    );
  }

  @Get('credit-notes/:creditNoteId')
  @ApiOperation({ summary: 'Retrieve administrative credit note details (credit-notes.read)' })
  @ApiOkResponse({ type: AdminCreditNoteResponseDto })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: CreditNoteErrorEnvelopeDto })
  getCreditNoteById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('creditNoteId', new ParseUUIDPipe({ version: '4' })) creditNoteId: string,
  ): Promise<AdminCreditNoteResponseDto> {
    return this.creditNoteService.getAdminCreditNoteById(actor, creditNoteId);
  }

  @Get('credit-notes')
  @ApiOperation({ summary: 'List credit notes with filtering and pagination (credit-notes.read)' })
  @ApiOkResponse({ type: AdminCreditNoteListResponseDto })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: CreditNoteErrorEnvelopeDto })
  listCreditNotes(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListCreditNotesQueryDto,
  ): Promise<AdminCreditNoteListResponseDto> {
    return this.creditNoteService.listAdminCreditNotes(actor, query);
  }

  @Get('credit-notes/:creditNoteId/download')
  @ApiOperation({ summary: 'Download verified credit note PDF (credit-notes.read)' })
  @ApiProduces('application/pdf')
  @ApiOkResponse({ description: 'Verified credit note PDF stream' })
  @ApiBadRequestResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: CreditNoteErrorEnvelopeDto })
  @ApiServiceUnavailableResponse({ type: CreditNoteErrorEnvelopeDto })
  async downloadCreditNotePdf(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('creditNoteId', new ParseUUIDPipe({ version: '4' })) creditNoteId: string,
    @CorrelationId() correlationId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.creditNoteService.downloadAdminCreditNotePdf(
      actor,
      creditNoteId,
      correlationId,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(HttpStatus.OK).send(file.buffer);
  }
}
