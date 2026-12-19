import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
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
import { SupportExceptionFilter } from './support-exception.filter';
import { SupportTicketService } from './support-ticket.service';
import {
  AddInternalNoteDto,
  AdminGetTicketQueryDto,
  AdminReplySupportTicketDto,
  AdminSupportTicketDetailDto,
  AdminSupportTicketListResponseDto,
  AssignSupportTicketDto,
  ListAdminTicketsQueryDto,
  ResolveSupportTicketDto,
  SupportErrorEnvelopeDto,
  SupportMessageResponseDto,
  SupportSlaDashboardResponseDto,
  UpdateSupportConfigurationDto,
  UpdateSupportTicketAdminDto,
} from './dto/support.dto';

@ApiTags('Admin Support Tickets')
@ApiBearerAuth('bearer')
@UseFilters(SupportExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin/support')
export class SupportAdminController {
  constructor(private readonly supportService: SupportTicketService) {}

  @Get('tickets')
  @ApiOperation({
    summary: 'List support tickets with filtering and pagination (support.tickets.read)',
  })
  @ApiOkResponse({ type: AdminSupportTicketListResponseDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  listTickets(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListAdminTicketsQueryDto,
  ): Promise<AdminSupportTicketListResponseDto> {
    return this.supportService.listAdminTickets(actor, query);
  }

  @Get('sla')
  @ApiOperation({
    summary: 'View aggregate SLA dashboard & overdue tickets (support.tickets.sla.read)',
  })
  @ApiOkResponse({ type: SupportSlaDashboardResponseDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  getSlaDashboard(
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<SupportSlaDashboardResponseDto> {
    return this.supportService.getSlaDashboard(actor);
  }

  @Get('configuration')
  @ApiOperation({ summary: 'View active support configuration (support.tickets.read)' })
  @ApiOkResponse({ description: 'Active support configuration' })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  getConfiguration(@CurrentActor() actor: AuthenticatedActor) {
    return this.supportService.getSupportConfiguration(actor);
  }

  @Put('configuration')
  @ApiOperation({
    summary:
      'Update support categories, attachment limits, reopen policy, and SLA targets (support.tickets.manage)',
  })
  @ApiOkResponse({ description: 'Updated active support configuration' })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  updateConfiguration(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UpdateSupportConfigurationDto,
    @CorrelationId() correlationId: string | undefined,
  ) {
    return this.supportService.updateSupportConfiguration(actor, dto, correlationId);
  }

  @Get('tickets/:ticketId')
  @ApiOperation({
    summary:
      'Retrieve support ticket details, public messages, history, and authorized internal notes (support.tickets.read)',
  })
  @ApiOkResponse({ type: AdminSupportTicketDetailDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  getTicketById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Query() query: AdminGetTicketQueryDto,
  ): Promise<AdminSupportTicketDetailDto> {
    return this.supportService.getAdminTicketById(actor, ticketId, query);
  }

  @Patch('tickets/:ticketId/assign')
  @ApiOperation({ summary: 'Assign ticket to active staff member (support.tickets.assign)' })
  @ApiOkResponse({ type: AdminSupportTicketDetailDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  @ApiConflictResponse({ type: SupportErrorEnvelopeDto })
  assignTicket(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Body() dto: AssignSupportTicketDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<AdminSupportTicketDetailDto> {
    return this.supportService.assignTicket(actor, ticketId, dto, correlationId);
  }

  @Patch('tickets/:ticketId')
  @ApiOperation({ summary: 'Update support ticket status and priority (support.tickets.manage)' })
  @ApiOkResponse({ type: AdminSupportTicketDetailDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  @ApiConflictResponse({ type: SupportErrorEnvelopeDto })
  updateTicket(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Body() dto: UpdateSupportTicketAdminDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<AdminSupportTicketDetailDto> {
    return this.supportService.updateTicketStatusOrPriority(actor, ticketId, dto, correlationId);
  }

  @Post('tickets/:ticketId/messages')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Post staff reply to support ticket (support.tickets.reply)' })
  @ApiCreatedResponse({ type: SupportMessageResponseDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  replyToTicket(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Body() dto: AdminReplySupportTicketDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<SupportMessageResponseDto> {
    return this.supportService.replyAsStaff(actor, ticketId, dto, correlationId);
  }

  @Post('tickets/:ticketId/internal-notes')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Add internal staff-only note (support.tickets.internal-notes)' })
  @ApiCreatedResponse({ type: SupportMessageResponseDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  addInternalNote(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Body() dto: AddInternalNoteDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<SupportMessageResponseDto> {
    return this.supportService.addInternalNote(actor, ticketId, dto, correlationId);
  }

  @Post('tickets/:ticketId/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Resolve a support ticket (support.tickets.manage)' })
  @ApiOkResponse({ type: AdminSupportTicketDetailDto })
  @ApiBadRequestResponse({ type: SupportErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: SupportErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: SupportErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: SupportErrorEnvelopeDto })
  @ApiConflictResponse({ type: SupportErrorEnvelopeDto })
  resolveTicket(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('ticketId', new ParseUUIDPipe({ version: '4' })) ticketId: string,
    @Body() dto: ResolveSupportTicketDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<AdminSupportTicketDetailDto> {
    return this.supportService.resolveTicket(actor, ticketId, dto, correlationId);
  }

  @Get('tickets/:ticketId/attachments/:attachmentId/download')
  @ApiOperation({
    summary: 'Download verified private ticket attachment (support.tickets.read)',
  })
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
    const file = await this.supportService.downloadAdminAttachment(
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
}
