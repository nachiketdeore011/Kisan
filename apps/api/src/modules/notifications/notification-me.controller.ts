import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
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
  CustomerNotificationItemResponseDto,
  CustomerNotificationListResponseDto,
  CustomerNotificationPreferencesResponseDto,
  CustomerPreferencesQueryDto,
  ListCustomerNotificationsQueryDto,
  MarkNotificationReadResponseDto,
  NotificationErrorEnvelopeDto,
  UpdateCustomerPreferencesDto,
} from './dto/notification.dto';

@ApiTags('Customer Notifications')
@ApiBearerAuth('bearer')
@UseFilters(NotificationExceptionFilter)
@UseGuards(ActorContextGuard)
@Controller('me')
export class NotificationMeController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get('notification-preferences')
  @ApiOperation({
    summary: 'Retrieve authenticated customer notification preferences (Customer only)',
    description:
      'Resolves ownership strictly from the authenticated customer account. Staff/guest callers receive 403; foreign target queries return 404.',
  })
  @ApiOkResponse({ type: CustomerNotificationPreferencesResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description: 'Non-customer actor attempting access (NOTIFICATION_PERMISSION_DENIED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description:
      'Preferences missing or foreign customer requested (NOTIFICATION_PREFERENCES_NOT_FOUND)',
    type: NotificationErrorEnvelopeDto,
  })
  getMyPreferences(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: CustomerPreferencesQueryDto,
  ): Promise<CustomerNotificationPreferencesResponseDto> {
    return this.notificationService.getCustomerPreferences(actor, query);
  }

  @Patch('notification-preferences')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Update authenticated customer notification preferences (Customer only)',
    description:
      'Updates transactional channel toggles or optional marketing consent separately, recording acting user, timestamp, and consent source.',
  })
  @ApiOkResponse({ type: CustomerNotificationPreferencesResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({
    description:
      'Missing, invalid, or expired authentication (AUTHENTICATION_REQUIRED, AUTHENTICATION_INVALID, AUTHENTICATION_EXPIRED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiForbiddenResponse({
    description:
      'Staff/guest caller, foreign customer target, or disallowed marketing consent change (NOTIFICATION_PERMISSION_DENIED, NOTIFICATION_CONSENT_UPDATE_DENIED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Customer preference profile not found (NOTIFICATION_PREFERENCES_NOT_FOUND)',
    type: NotificationErrorEnvelopeDto,
  })
  updateMyPreferences(
    @CurrentActor() actor: AuthenticatedActor,
    @Body() dto: UpdateCustomerPreferencesDto,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<CustomerNotificationPreferencesResponseDto> {
    return this.notificationService.updateCustomerPreferences(actor, dto, correlationId);
  }

  @Get('notifications')
  @ApiOperation({
    summary: 'List authenticated customer notification history (Customer only)',
    description:
      'Derives recipient strictly from customer authentication. Arbitrary recipient overrides return 404; empty results return 200 with [].',
  })
  @ApiOkResponse({ type: CustomerNotificationListResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: NotificationErrorEnvelopeDto })
  @ApiForbiddenResponse({
    description: 'Staff or guest caller denied (NOTIFICATION_PERMISSION_DENIED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Arbitrary or foreign recipient requested (NOTIFICATION_NOT_FOUND)',
    type: NotificationErrorEnvelopeDto,
  })
  listMyNotifications(
    @CurrentActor() actor: AuthenticatedActor,
    @Query() query: ListCustomerNotificationsQueryDto,
  ): Promise<CustomerNotificationListResponseDto> {
    return this.notificationService.listCustomerNotifications(actor, query);
  }

  @Get('notifications/:notificationId')
  @ApiOperation({
    summary: 'Retrieve customer notification details (Owning customer only)',
    description:
      'Verifies ownership strictly from authenticated customer ID and redacts sensitive content. Foreign IDs return 404.',
  })
  @ApiOkResponse({ type: CustomerNotificationItemResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: NotificationErrorEnvelopeDto })
  @ApiForbiddenResponse({
    description: 'Non-customer actor denied (NOTIFICATION_PERMISSION_DENIED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Notification missing or belongs to another customer (NOTIFICATION_NOT_FOUND)',
    type: NotificationErrorEnvelopeDto,
  })
  getMyNotificationById(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('notificationId', new ParseUUIDPipe({ version: '4' })) notificationId: string,
  ): Promise<CustomerNotificationItemResponseDto> {
    return this.notificationService.getCustomerNotificationDetails(actor, notificationId);
  }

  @Patch('notifications/:notificationId/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark owning customer notification as read (Owning customer only)',
    description:
      'Idempotently marks a notification as read without modifying deliveryStatus. Foreign notifications return 404.',
  })
  @ApiOkResponse({ type: MarkNotificationReadResponseDto })
  @ApiBadRequestResponse({ type: NotificationErrorEnvelopeDto })
  @ApiUnauthorizedResponse({ type: NotificationErrorEnvelopeDto })
  @ApiForbiddenResponse({
    description: 'Staff or guest actor denied (NOTIFICATION_PERMISSION_DENIED)',
    type: NotificationErrorEnvelopeDto,
  })
  @ApiNotFoundResponse({
    description: 'Notification missing or belongs to another customer (NOTIFICATION_NOT_FOUND)',
    type: NotificationErrorEnvelopeDto,
  })
  markMyNotificationRead(
    @CurrentActor() actor: AuthenticatedActor,
    @Param('notificationId', new ParseUUIDPipe({ version: '4' })) notificationId: string,
    @CorrelationId() correlationId: string | undefined,
  ): Promise<MarkNotificationReadResponseDto> {
    return this.notificationService.markCustomerNotificationRead(
      actor,
      notificationId,
      correlationId,
    );
  }
}
