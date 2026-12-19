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
  Query,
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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { CorrelationId } from '../../common/decorators/correlation-id.decorator';
import { CurrentActor } from '../../common/decorators/current-actor.decorator';
import { ActorContextGuard } from '../../common/guards/actor-context.guard';
import { NotificationExceptionFilter } from './notification-exception.filter';
import { NotificationService } from './notification.service';
import {
  AdminNotificationDetailResponseDto,
  AdminNotificationListResponseDto,
  CreateNotificationTemplateDto,
  ListAdminNotificationsQueryDto,
  NotificationErrorEnvelopeDto,
  NotificationTemplateResponseDto,
  RetryNotificationDto,
  RetryNotificationResponseDto,
  UpdateNotificationTemplateDto,
} from './dto/notification.dto';

@ApiTags('Admin Notifications')
@ApiBearerAuth('bearer')
@UseFilters(NotificationExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('admin')
export class NotificationAdminController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get('notifications/:notificationId')
  @ApiOperation({
    summary:
      'Inspect administrative notification record with redacted secrets (notifications.read)',
    description:
      'Requires Staff actor with DB-assigned notifications.read permission. Applies staff data-access scope and redacts sensitive payloads.',
  })
  @ApiOkResponse({ type: AdminNotificationDetailResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description:
      'Customer/guest caller or staff lacking notifications.read permission (NOTIFICATION_PERMISSION_DENIED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Notification not found or outside staff scope (NOTIFICATION_NOT_FOUND)',
    type: NotificationErrorEnvelopeDto,
  })
  getNotificationById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('notificationId', new ParseUUIDPipe({ version: '4' })) notificationId: string,
  ): Promise<AdminNotificationDetailResponseDto> {
    return this.notificationService.getAdminNotificationById(actor, notificationId);
  }

  @Post('notifications/:notificationId/retry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Retry an eligible failed notification (notifications.retry)',
    description:
      'Requires Staff actor with explicit DB-assigned notifications.retry permission. Enqueues retry job only after authorization and audit logging.',
  })
  @ApiAcceptedResponse({ type: RetryNotificationResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: NotificationErrorEnvelopeDto })
  @ApiForbiddenResponse({
    description:
      'Customer/guest caller or staff lacking notifications.retry permission (NOTIFICATION_PERMISSION_DENIED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({ type: NotificationErrorEnvelopeDto })
  @ApiConflictResponse({
    description:
      'Notification cannot be retried in current state (NOTIFICATION_NOT_ELIGIBLE_FOR_RETRY)',
    type: NotificationErrorEnvelopeDto,
  })
  retryNotification(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('notificationId', new ParseUUIDPipe({ version: '4' })) notificationId: string,
    @Body() dto: RetryNotificationDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<RetryNotificationResponseDto> {
    return this.notificationService.retryAdminNotification(
      actor,
      notificationId,
      dto,
      correlationId,
    );
  }

  @Get('notifications')
  @ApiOperation({
    summary: 'List administrative notification records within caller scope (notifications.read)',
  })
  @ApiOkResponse({ type: AdminNotificationListResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: NotificationErrorEnvelopeDto })
  @ApiForbiddenResponse({
    description:
      'Customer/guest caller or staff lacking notifications.read permission (NOTIFICATION_PERMISSION_DENIED)',
    type: NotificationErrorEnvelopeDto,
  })
  listNotifications(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListAdminNotificationsQueryDto,
  ): Promise<AdminNotificationListResponseDto> {
    return this.notificationService.listAdminNotifications(actor, query);
  }

  @Get('notification-templates')
  @ApiOperation({
    summary: 'List notification templates (notifications.templates.read)',
  })
  @ApiOkResponse({ type: [NotificationTemplateResponseDto] })
  @ApiUnauthorizedResponse({ type: NotificationErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: NotificationErrorEnvelopeDto })
  listTemplates(
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<NotificationTemplateResponseDto[]> {
    return this.notificationService.listTemplates(actor);
  }

  @Post('notification-templates')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a notification template (notifications.templates.manage)',
  })
  @ApiCreatedResponse({ type: NotificationTemplateResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: NotificationErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: NotificationErrorEnvelopeDto })
  @ApiConflictResponse({ type: NotificationErrorEnvelopeDto })
  createTemplate(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: CreateNotificationTemplateDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<NotificationTemplateResponseDto> {
    return this.notificationService.createTemplate(actor, dto, correlationId);
  }

  @Patch('notification-templates/:templateId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Update a notification template (notifications.templates.manage)',
  })
  @ApiOkResponse({ type: NotificationTemplateResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: NotificationErrorEnvelopeDto })
  @ApiForbiddenResponse({ type: NotificationErrorEnvelopeDto })
  @ApiNotFoundResponse({ type: NotificationErrorEnvelopeDto })
  updateTemplate(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('templateId', new ParseUUIDPipe({ version: '4' })) templateId: string,
    @Body() dto: UpdateNotificationTemplateDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<NotificationTemplateResponseDto> {
    return this.notificationService.updateTemplate(actor, templateId, dto, correlationId);
  }
}
