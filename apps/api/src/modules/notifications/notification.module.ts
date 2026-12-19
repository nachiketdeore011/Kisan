import { Module } from '@nestjs/common';
import { DomainNotificationEventsService } from './domain-notification-events.service';
import { NotificationAccessPolicy } from './notification-access.policy';
import { NotificationAdminController } from './notification-admin.controller';
import { NotificationExceptionFilter } from './notification-exception.filter';
import { NotificationMeController } from './notification-me.controller';
import { NotificationWebhookController } from './notification-webhook.controller';
import { NotificationQueueService } from './notification.queue';
import { NotificationRepository } from './notification.repository';
import { NotificationService } from './notification.service';
import { NotificationProviderRegistry } from './providers/notification-provider.registry';

@Module({
  controllers: [
    NotificationMeController,
    NotificationAdminController,
    NotificationWebhookController,
  ],
  providers: [
    NotificationRepository,
    NotificationAccessPolicy,
    NotificationQueueService,
    NotificationProviderRegistry,
    NotificationService,
    DomainNotificationEventsService,
    NotificationExceptionFilter,
  ],
  exports: [
    NotificationService,
    NotificationQueueService,
    NotificationProviderRegistry,
    DomainNotificationEventsService,
  ],
})
export class NotificationModule {}
