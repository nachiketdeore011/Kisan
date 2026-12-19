import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  PreferredLanguage,
} from '../../generated/prisma/client';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import { NotificationQueueService } from '../notifications/notification.queue';

export type CustomerSupportNotificationTrigger =
  | 'TICKET_CREATED'
  | 'STAFF_REPLIED'
  | 'STATUS_CHANGED'
  | 'WAITING_FOR_CUSTOMER'
  | 'TICKET_RESOLVED'
  | 'TICKET_REOPENED';

export type StaffSupportNotificationTrigger =
  'TICKET_ASSIGNED' | 'CUSTOMER_REPLIED' | 'TICKET_REOPENED';

@Injectable()
export class SupportNotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationQueue: NotificationQueueService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async notifyCustomerVisibleEvent(params: {
    trigger: CustomerSupportNotificationTrigger;
    dedupKey: string;
    ticketId: string;
    ticketNumber: string;
    customerId: string | null;
    orderId: string | null;
    correlationId?: string;
  }): Promise<void> {
    if (!params.customerId) {
      return;
    }

    try {
      const existing = await this.prisma.notification.findFirst({
        where: {
          customerId: params.customerId,
          providerMessageRef: params.dedupKey,
        },
        select: { id: true },
      });
      if (existing) {
        return;
      }

      const customer = await this.prisma.customerProfile.findUnique({
        where: { id: params.customerId },
        include: { user: true, notificationPreference: true },
      });
      if (!customer) {
        return;
      }

      const pref = customer.notificationPreference;
      const inAppEnabled = pref ? pref.transactionalInAppEnabled : true;
      const emailEnabled = pref
        ? pref.transactionalEmailEnabled && Boolean(customer.user.email)
        : Boolean(customer.user.email);
      const channel = inAppEnabled
        ? NotificationChannel.IN_APP
        : emailEnabled
          ? NotificationChannel.EMAIL
          : NotificationChannel.IN_APP;

      const localized = this.buildLocalizedMessage(
        customer.preferredLanguage,
        params.trigger,
        params.ticketNumber,
      );

      const recipientMasked =
        channel === NotificationChannel.EMAIL && customer.user.email
          ? this.maskEmail(customer.user.email)
          : this.maskMobile(customer.user.mobileNumber);

      // Delivery starts as QUEUED; provider acceptance alone never marks DELIVERED
      const created = await this.prisma.notification.create({
        data: {
          customerId: customer.id,
          userId: customer.userId,
          orderId: params.orderId,
          channel,
          category: NotificationCategory.TRANSACTIONAL_ORDER,
          recipientMasked,
          title: localized.title,
          customerSafeMessage: localized.body,
          containsSensitiveData: false,
          deliveryStatus: NotificationDeliveryStatus.QUEUED,
          providerName: 'MOCK_DISPATCHER',
          providerMessageRef: params.dedupKey,
          providerMetadataRedacted: {
            sourceModule: 'support',
            supportEvent: params.trigger,
            ticketId: params.ticketId,
            dedupKey: params.dedupKey,
          },
        },
      });

      await this.notificationQueue.enqueueDispatchNotification({
        notificationId: created.id,
        correlationId: params.correlationId,
      });
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'SupportNotificationService',
        requestId: params.correlationId ?? 'unknown',
        action: 'support_customer_notification_failed',
        ticketId: params.ticketId,
        trigger: params.trigger,
        message: error instanceof Error ? error.message : 'Notification dispatch failed',
      });
    }
  }

  async notifyStaffEvent(params: {
    trigger: StaffSupportNotificationTrigger;
    dedupKey: string;
    ticketId: string;
    ticketNumber: string;
    staffUserId: string | null;
    orderId: string | null;
    correlationId?: string;
  }): Promise<void> {
    if (!params.staffUserId) {
      return;
    }

    try {
      const existing = await this.prisma.notification.findFirst({
        where: {
          userId: params.staffUserId,
          providerMessageRef: params.dedupKey,
        },
        select: { id: true },
      });
      if (existing) {
        return;
      }

      const staffUser = await this.prisma.user.findUnique({
        where: { id: params.staffUserId },
      });
      if (!staffUser) {
        return;
      }

      const created = await this.prisma.notification.create({
        data: {
          customerId: null,
          userId: staffUser.id,
          orderId: params.orderId,
          channel: NotificationChannel.IN_APP,
          category: NotificationCategory.OPERATIONAL_ALERT,
          recipientMasked: this.maskMobile(staffUser.mobileNumber),
          title: `Support Alert: ${params.ticketNumber}`,
          customerSafeMessage: `Support ticket ${params.ticketNumber} trigger: ${params.trigger}.`,
          containsSensitiveData: false,
          deliveryStatus: NotificationDeliveryStatus.QUEUED,
          providerName: 'MOCK_DISPATCHER',
          providerMessageRef: params.dedupKey,
          providerMetadataRedacted: {
            sourceModule: 'support',
            supportEvent: params.trigger,
            ticketId: params.ticketId,
            dedupKey: params.dedupKey,
          },
        },
      });

      await this.notificationQueue.enqueueDispatchNotification({
        notificationId: created.id,
        correlationId: params.correlationId,
      });
    } catch {
      // Operational notification failures never block ticket workflow
    }
  }

  private buildLocalizedMessage(
    lang: PreferredLanguage,
    trigger: CustomerSupportNotificationTrigger,
    ticketNumber: string,
  ): { title: string; body: string } {
    if (lang === PreferredLanguage.HINDI) {
      switch (trigger) {
        case 'TICKET_CREATED':
          return {
            title: `सहायता टिकट ${ticketNumber} बनाया गया`,
            body: `आपका सहायता अनुरोध ${ticketNumber} दर्ज हो गया है।`,
          };
        case 'STAFF_REPLIED':
          return {
            title: `टिकट ${ticketNumber} पर नया उत्तर`,
            body: `हमारी सहायता टीम ने आपके टिकट ${ticketNumber} पर उत्तर दिया है।`,
          };
        case 'TICKET_RESOLVED':
          return {
            title: `टिकट ${ticketNumber} हल हो गया है`,
            body: `आपका सहायता टिकट ${ticketNumber} हल हो गया है।`,
          };
        default:
          return {
            title: `टिकट ${ticketNumber} अपडेट`,
            body: `आपका सहायता टिकट ${ticketNumber} अपडेट किया गया है।`,
          };
      }
    }

    if (lang === PreferredLanguage.MARATHI) {
      switch (trigger) {
        case 'TICKET_CREATED':
          return {
            title: `मदत तिकीट ${ticketNumber} तयार झाले`,
            body: `तुमची विनंती ${ticketNumber} नोंदवली आहे.`,
          };
        case 'STAFF_REPLIED':
          return {
            title: `तिकीट ${ticketNumber} वर नवीन उत्तर`,
            body: `आमच्या पथकाने तिकीट ${ticketNumber} वर उत्तर दिले आहे.`,
          };
        case 'TICKET_RESOLVED':
          return {
            title: `तिकीट ${ticketNumber} सोडवले गेले`,
            body: `तुमचे तिकीट ${ticketNumber} सोडवले गेले आहे.`,
          };
        default:
          return {
            title: `तिकीट ${ticketNumber} अद्यतन`,
            body: `तुमचे तिकीट ${ticketNumber} अद्यतनित केले आहे.`,
          };
      }
    }

    switch (trigger) {
      case 'TICKET_CREATED':
        return {
          title: `Support Ticket ${ticketNumber} Created`,
          body: `Your support request ${ticketNumber} has been received.`,
        };
      case 'STAFF_REPLIED':
        return {
          title: `New Reply on Ticket ${ticketNumber}`,
          body: `Our support team replied to ticket ${ticketNumber}.`,
        };
      case 'WAITING_FOR_CUSTOMER':
        return {
          title: `Response Needed on Ticket ${ticketNumber}`,
          body: `Ticket ${ticketNumber} is waiting for your reply.`,
        };
      case 'TICKET_RESOLVED':
        return {
          title: `Support Ticket ${ticketNumber} Resolved`,
          body: `Support ticket ${ticketNumber} has been resolved.`,
        };
      case 'TICKET_REOPENED':
        return {
          title: `Support Ticket ${ticketNumber} Reopened`,
          body: `Support ticket ${ticketNumber} has been reopened.`,
        };
      default:
        return {
          title: `Support Ticket ${ticketNumber} Updated`,
          body: `Support ticket ${ticketNumber} status has been updated.`,
        };
    }
  }

  private maskMobile(mobile: string): string {
    if (mobile.length <= 4) return '****';
    return `${mobile.slice(0, 4)}****${mobile.slice(-2)}`;
  }

  private maskEmail(email: string): string {
    const [local, domain] = email.split('@');
    if (!local || !domain) return '***';
    return `${local.slice(0, 1)}***@${domain}`;
  }
}
