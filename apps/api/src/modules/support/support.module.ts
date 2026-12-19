import { Module } from '@nestjs/common';
import { NotificationModule } from '../notifications/notification.module';
import { SupportAccessPolicy } from './support-access.policy';
import { SupportAdminController } from './support-admin.controller';
import { SupportCustomerController } from './support-customer.controller';
import { SupportExceptionFilter } from './support-exception.filter';
import { SupportLifecycleService } from './support-lifecycle.service';
import { SupportNotificationService } from './support-notification.service';
import { SupportNumberingService } from './support-numbering.service';
import { SupportRateLimitService } from './support-rate-limit.service';
import { SupportRepository } from './support.repository';
import { SupportTicketService } from './support-ticket.service';

@Module({
  imports: [NotificationModule],
  controllers: [SupportCustomerController, SupportAdminController],
  providers: [
    SupportRepository,
    SupportAccessPolicy,
    SupportLifecycleService,
    SupportNumberingService,
    SupportRateLimitService,
    SupportNotificationService,
    SupportExceptionFilter,
    SupportTicketService,
  ],
  exports: [SupportTicketService],
})
export class SupportModule {}
