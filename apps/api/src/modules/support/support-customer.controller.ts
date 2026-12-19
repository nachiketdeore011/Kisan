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
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiSecurity,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { SupportExceptionFilter } from './support-exception.filter';
import { SupportTicketService } from './support-ticket.service';
import {
  CreateSupportTicketDto,
  CreateSupportTicketResponseDto,
  CustomerSupportTicketDetailDto,
  CustomerSupportTicketListResponseDto,
  ListCustomerTicketsQueryDto,
  ReopenSupportTicketDto,
  ReplySupportTicketDto,
  SupportAttachmentResponseDto,
  SupportErrorEnvelopeDto,
  SupportMessageResponseDto,
  UploadSupportAttachmentBodyDto,
} from './dto/support.dto';

@ApiTags('Customer Support Tickets')
@ApiBearerAuth('bearer')
@ApiSecurity('guest-order-token')
@UseFilters(SupportExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('support/tickets')
export class SupportCustomerController {
  constructor(private readonly supportService: SupportTicketService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a customer or verified-guest support ticket' })
  @ApiHeader({
    name: 'x-guest-order-token',
    required: false,
    description: 'Signed guest-order verification token for verified guest orders',
  })
  @ApiCreatedResponse({ type: CreateSupportTicketResponseDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  @ApiTooManyRequestsResponse({ type: SupportErrorEnvelopeDto })
  createTicket(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateSupportTicketDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<CreateSupportTicketResponseDto> {
    return this.supportService.createCustomerOrGuestTicket(actor, dto, correlationId);
  }

  @Get()
  @ApiOperation({ summary: 'List support tickets for authenticated customer or verified guest' })
  @ApiOkResponse({ type: CustomerSupportTicketListResponseDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  listTickets(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListCustomerTicketsQueryDto,
  ): Promise<CustomerSupportTicketListResponseDto> {
    return this.supportService.listCustomerTickets(actor, query);
  }

  @Get(':ticketId')
  @ApiOperation({ summary: 'Retrieve ticket details and public messages only' })
  @ApiOkResponse({ type: CustomerSupportTicketDetailDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  getTicketDetails(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
  ): Promise<CustomerSupportTicketDetailDto> {
    return this.supportService.getCustomerTicketDetails(actor, ticketId);
  }

  @Post(':ticketId/messages')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Post a public reply to an owned support ticket' })
  @ApiCreatedResponse({ type: SupportMessageResponseDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  @ApiConflictResponse({ type: SupportErrorEnvelopeDto })
  @ApiTooManyRequestsResponse({ type: SupportErrorEnvelopeDto })
  replyToTicket(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Body() dto: ReplySupportTicketDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<SupportMessageResponseDto> {
    return this.supportService.replyAsCustomer(actor, ticketId, dto, correlationId);
  }

  @Post(':ticketId/attachments')
  @HttpCode(HttpStatus.CREATED)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 25 * 1024 * 1024 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload an image or PDF attachment to an owned support ticket' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
        messageId: { type: 'string', format: 'uuid' },
      },
    },
  })
  @ApiCreatedResponse({ type: SupportAttachmentResponseDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  @ApiPayloadTooLargeResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnsupportedMediaTypeResponse({ type: SupportErrorEnvelopeDto })
  @ApiServiceUnavailableResponse({ type: SupportErrorEnvelopeDto })
  uploadAttachment(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @UploadedFile()
    file: { originalname: string; mimetype: string; size: number; buffer: Buffer } | undefined,
    @Body() body: UploadSupportAttachmentBodyDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<SupportAttachmentResponseDto> {
    return this.supportService.uploadCustomerAttachment(
      actor,
      ticketId,
      file,
      body.messageId,
      correlationId,
    );
  }

  @Get(':ticketId/attachments/:attachmentId/download')
  @ApiOperation({ summary: 'Download verified private attachment belonging to owned ticket' })
  @ApiProduces('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  @ApiOkResponse({ description: 'Attachment binary stream' })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  @ApiServiceUnavailableResponse({ type: SupportErrorEnvelopeDto })
  async downloadAttachment(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Param('attachmentId', new ParseUUIDPipe({ version: '4' })) attachmentId: string,
    @CorrelationId() correlationId: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.supportService.downloadCustomerAttachment(
      actor,
      ticketId,
      attachmentId,
      correlationId,
    );
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(HttpStatus.OK).send(file.buffer);
  }

  @Post(':ticketId/reopen')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Reopen an eligible resolved support ticket' })
  @ApiOkResponse({ type: CustomerSupportTicketDetailDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  @ApiConflictResponse({ type: SupportErrorEnvelopeDto })
  reopenTicket(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Body() dto: ReopenSupportTicketDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<CustomerSupportTicketDetailDto> {
    return this.supportService.reopenCustomerTicket(actor, ticketId, dto, correlationId);
  }
}
