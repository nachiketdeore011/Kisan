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

export type CustomerFulfilmentNotificationTrigger =
  | 'FULFILMENT_SCHEDULED'
  | 'SLOT_CONFIRMED'
  | 'WAREHOUSE_PREP_STARTED'
  | 'ORDER_PACKED'
  | 'PICKUP_READY'
  | 'DELIVERY_ASSIGNED'
  | 'OUT_FOR_DELIVERY'
  | 'VERIFICATION_INSTRUCTIONS'
  | 'DELIVERY_FAILED'
  | 'FULFILMENT_RESCHEDULED'
  | 'DELIVERY_COMPLETED'
  | 'PICKUP_COMPLETED'
  | 'SUNDAY_PREORDER_CONFIRMED';

export type StaffFulfilmentNotificationTrigger =
  'NO_AGENT_AVAILABLE' | 'DELIVERY_ASSIGNED' | 'DELIVERY_FAILED_ESCALATED';

type OtpObserver = (payload: {
  fulfilmentId: string;
  orderId: string;
  verificationId: string;
  plaintextOtp: string;
}) => void;

@Injectable()
export class FulfilmentNotificationService {
  private readonly otpObservers = new Set<OtpObserver>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationQueue: NotificationQueueService,
    private readonly logger: StructuredLoggerService,
  ) {}

  registerOtpObserver(observer: OtpObserver): () => void {
    this.otpObservers.add(observer);
    return () => {
      this.otpObservers.delete(observer);
    };
  }

  emitEphemeralOtpDispatch(payload: {
    fulfilmentId: string;
    orderId: string;
    verificationId: string;
    plaintextOtp: string;
  }): void {
    for (const observer of this.otpObservers) {
      try {
        observer(payload);
      } catch {
        // Observer hooks must never break notification workflow
      }
    }
  }

  async notifyCustomerEvent(params: {
    trigger: CustomerFulfilmentNotificationTrigger;
    dedupKey: string;
    fulfilmentId: string;
    orderId: string;
    orderNumber: string;
    customerId: string | null;
    containsSensitiveVerification?: boolean;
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

      const localized = this.buildLocalizedCustomerMessage(
        customer.preferredLanguage,
        params.trigger,
        params.orderNumber,
      );

      const recipientMasked =
        channel === NotificationChannel.EMAIL && customer.user.email
          ? this.maskEmail(customer.user.email)
          : this.maskMobile(customer.user.mobileNumber);

      // Persisted notification record NEVER contains raw OTP, hashes, or QR secrets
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
          containsSensitiveData: Boolean(params.containsSensitiveVerification),
          deliveryStatus: NotificationDeliveryStatus.QUEUED,
          providerName: 'MOCK_DISPATCHER',
          providerMessageRef: params.dedupKey,
          providerMetadataRedacted: {
            sourceModule: 'fulfilment',
            fulfilmentEvent: params.trigger,
            fulfilmentId: params.fulfilmentId,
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
        context: 'FulfilmentNotificationService',
        requestId: params.correlationId ?? 'unknown',
        action: 'fulfilment_customer_notification_failed',
        fulfilmentId: params.fulfilmentId,
        trigger: params.trigger,
        message: error instanceof Error ? error.message : 'Notification dispatch failed',
      });
    }
  }

  async notifyStaffAlert(params: {
    trigger: StaffFulfilmentNotificationTrigger;
    dedupKey: string;
    fulfilmentId: string;
    orderId: string;
    orderNumber: string;
    staffUserIds: string[];
    correlationId?: string;
  }): Promise<void> {
    for (const staffUserId of params.staffUserIds) {
      try {
        const existing = await this.prisma.notification.findFirst({
          where: {
            userId: staffUserId,
            providerMessageRef: `${params.dedupKey}_${staffUserId}`,
          },
          select: { id: true },
        });
        if (existing) {
          continue;
        }

        const user = await this.prisma.user.findUnique({ where: { id: staffUserId } });
        if (!user) {
          continue;
        }

        const created = await this.prisma.notification.create({
          data: {
            customerId: null,
            userId: user.id,
            orderId: params.orderId,
            channel: NotificationChannel.IN_APP,
            category: NotificationCategory.OPERATIONAL_ALERT,
            recipientMasked: this.maskMobile(user.mobileNumber),
            title: `Fulfilment Alert: ${params.orderNumber}`,
            customerSafeMessage: `Order ${params.orderNumber} fulfilment event: ${params.trigger}.`,
            containsSensitiveData: false,
            deliveryStatus: NotificationDeliveryStatus.QUEUED,
            providerName: 'MOCK_DISPATCHER',
            providerMessageRef: `${params.dedupKey}_${staffUserId}`,
            providerMetadataRedacted: {
              sourceModule: 'fulfilment',
              staffEvent: params.trigger,
              fulfilmentId: params.fulfilmentId,
            },
          },
        });

        await this.notificationQueue.enqueueDispatchNotification({
          notificationId: created.id,
          correlationId: params.correlationId,
        });
      } catch {
        // Operational alerts must never break core fulfilment mutations
      }
    }
  }

  private buildLocalizedCustomerMessage(
    lang: PreferredLanguage,
    trigger: CustomerFulfilmentNotificationTrigger,
    orderNumber: string,
  ): { title: string; body: string } {
    if (lang === PreferredLanguage.HINDI) {
      switch (trigger) {
        case 'FULFILMENT_SCHEDULED':
        case 'SLOT_CONFIRMED':
          return {
            title: `ऑर्डर ${orderNumber} डिलीवरी स्लॉट तय हो गया`,
            body: `आपका ऑर्डर ${orderNumber} निर्धारित समय के लिए शेड्यूल किया गया है।`,
          };
        case 'OUT_FOR_DELIVERY':
          return {
            title: `ऑर्डर ${orderNumber} डिलीवरी के लिए निकल गया है`,
            body: `आपका ऑर्डर ${orderNumber} रास्ते में है।`,
          };
        case 'VERIFICATION_INSTRUCTIONS':
          return {
            title: `ऑर्डर ${orderNumber} सत्यापन सूचना`,
            body: `आपका सत्यापन कोड आपके पंजीकृत संपर्क पर भेजा गया है।`,
          };
        case 'DELIVERY_COMPLETED':
        case 'PICKUP_COMPLETED':
          return {
            title: `ऑर्डर ${orderNumber} सफलतापूर्वक पूरा हुआ`,
            body: `आपका ऑर्डर ${orderNumber} सत्यापन के बाद सफलतापूर्वक सौंप दिया गया है।`,
          };
        default:
          return {
            title: `ऑर्डर ${orderNumber} फुलफिलमेंट अपडेट`,
            body: `ऑर्डर ${orderNumber} की डिलीवरी स्थिति अपडेट हुई है।`,
          };
      }
    }

    if (lang === PreferredLanguage.MARATHI) {
      switch (trigger) {
        case 'FULFILMENT_SCHEDULED':
        case 'SLOT_CONFIRMED':
          return {
            title: `ऑर्डर ${orderNumber} डिलिव्हरी स्लॉट निश्चित झाला`,
            body: `तुमची ऑर्डर ${orderNumber} निवडलेल्या वेळेसाठी निश्चित केली आहे.`,
          };
        case 'OUT_FOR_DELIVERY':
          return {
            title: `ऑर्डर ${orderNumber} डिलिव्हरीसाठी निघाली आहे`,
            body: `तुमची ऑर्डर ${orderNumber} लवकरच पोहोचेल.`,
          };
        case 'VERIFICATION_INSTRUCTIONS':
          return {
            title: `ऑर्डर ${orderNumber} पडताळणी माहिती`,
            body: `तुमचा पडताळणी कोड नोंदणीकृत संपर्कावर पाठवला आहे.`,
          };
        case 'DELIVERY_COMPLETED':
        case 'PICKUP_COMPLETED':
          return {
            title: `ऑर्डर ${orderNumber} यशस्वीरित्या पूर्ण झाली`,
            body: `पडताळणीनंतर तुमची ऑर्डर ${orderNumber} सुपूर्द केली आहे.`,
          };
        default:
          return {
            title: `ऑर्डर ${orderNumber} अद्यतन`,
            body: `ऑर्डर ${orderNumber} ची स्थिती अद्यतनित केली आहे.`,
          };
      }
    }

    switch (trigger) {
      case 'FULFILMENT_SCHEDULED':
        return {
          title: `Order ${orderNumber} Fulfilment Scheduled`,
          body: `Your fulfilment schedule for order ${orderNumber} is confirmed.`,
        };
      case 'SLOT_CONFIRMED':
        return {
          title: `Slot Confirmed for ${orderNumber}`,
          body: `Your selected delivery or pickup slot for order ${orderNumber} is reserved.`,
        };
      case 'WAREHOUSE_PREP_STARTED':
        return {
          title: `Order ${orderNumber} Preparation Started`,
          body: `Our warehouse team has started preparing order ${orderNumber}.`,
        };
      case 'ORDER_PACKED':
        return {
          title: `Order ${orderNumber} Packed`,
          body: `Order ${orderNumber} has been packed and verified for dispatch.`,
        };
      case 'PICKUP_READY':
        return {
          title: `Order ${orderNumber} Ready for Pickup`,
          body: `Order ${orderNumber} is ready at the selected store pickup location.`,
        };
      case 'DELIVERY_ASSIGNED':
        return {
          title: `Delivery Partner Assigned for ${orderNumber}`,
          body: `A delivery partner has been assigned for order ${orderNumber}.`,
        };
      case 'OUT_FOR_DELIVERY':
        return {
          title: `Order ${orderNumber} Out for Delivery`,
          body: `Your order ${orderNumber} is out for delivery.`,
        };
      case 'VERIFICATION_INSTRUCTIONS':
        return {
          title: `Verification Code Issued for ${orderNumber}`,
          body: `A delivery or pickup verification code has been issued to your registered contact.`,
        };
      case 'DELIVERY_FAILED':
        return {
          title: `Delivery Attempt Unsuccessful for ${orderNumber}`,
          body: `We could not complete delivery for order ${orderNumber}. Please review or reschedule your slot.`,
        };
      case 'FULFILMENT_RESCHEDULED':
        return {
          title: `Order ${orderNumber} Rescheduled`,
          body: `Your fulfilment slot for order ${orderNumber} has been updated.`,
        };
      case 'DELIVERY_COMPLETED':
        return {
          title: `Order ${orderNumber} Delivered`,
          body: `Your order ${orderNumber} has been delivered and verified.`,
        };
      case 'PICKUP_COMPLETED':
        return {
          title: `Order ${orderNumber} Picked Up`,
          body: `Your store pickup for order ${orderNumber} is verified and complete.`,
        };
      case 'SUNDAY_PREORDER_CONFIRMED':
        return {
          title: `Sunday Preorder Confirmed for ${orderNumber}`,
          body: `Your Sunday preorder fulfilment for order ${orderNumber} is scheduled.`,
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
