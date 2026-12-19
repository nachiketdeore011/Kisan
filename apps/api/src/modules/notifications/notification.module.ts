import { Module } from '@nestjs/common';
import { NotificationAccessPolicy } from './notification-access.policy';
import { NotificationAdminController } from './notification-admin.controller';
import { NotificationExceptionFilter } from './notification-exception.filter';
import { NotificationMeController } from './notification-me.controller';
import { NotificationQueueService } from './notification.queue';
import { NotificationRepository } from './notification.repository';
import { NotificationService } from './notification.service';

@Module({
  controllers: [NotificationMeController, NotificationAdminController],
  providers: [
    NotificationRepository,
    NotificationAccessPolicy,
    NotificationQueueService,
    NotificationService,
    NotificationExceptionFilter,
  ],
  exports: [NotificationService, NotificationQueueService],
})
export class NotificationModule {}
