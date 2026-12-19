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

export type BusinessNotificationTrigger =
  | 'BUSINESS_APPLICATION_SUBMITTED'
  | 'BUSINESS_APPLICATION_APPROVED'
  | 'BUSINESS_APPLICATION_REJECTED'
  | 'BUSINESS_APPLICATION_INFO_REQUIRED'
  | 'BUSINESS_DOCUMENT_VERIFIED'
  | 'BUSINESS_DOCUMENT_REJECTED'
  | 'BUSINESS_ACCOUNT_SUSPENDED'
  | 'BUSINESS_ACCOUNT_REACTIVATED'
  | 'BUSINESS_PRICING_TIER_ASSIGNED'
  | 'BUSINESS_ORDER_CREATED'
  | 'BUSINESS_ORDER_CONFIRMED'
  | 'BUSINESS_PAYMENT_VERIFIED'
  | 'BUSINESS_ORDER_DISPATCHED'
  | 'BUSINESS_ORDER_DELIVERED'
  | 'BUSINESS_INVOICE_ISSUED';

@Injectable()
export class BusinessNotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationQueue: NotificationQueueService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async notifyBusinessCustomer(params: {
    trigger: BusinessNotificationTrigger;
    dedupKey: string;
    customerId: string;
    businessName: string;
    orderId?: string;
    orderNumber?: string;
    tierName?: string;
    reason?: string;
    correlationId?: string;
  }): Promise<void> {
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

      const localized = this.buildMessage(customer.preferredLanguage, params);
      const recipientMasked =
        channel === NotificationChannel.EMAIL
          ? (customer.user.email ?? 'business-email').replace(/(.{2}).+(@.+)/, '$1***$2')
          : customer.user.mobileNumber.slice(0, 4) + '****' + customer.user.mobileNumber.slice(-2);

      const created = await this.prisma.notification.create({
        data: {
          customerId: customer.id,
          userId: customer.userId,
          orderId: params.orderId ?? null,
          channel,
          category: NotificationCategory.TRANSACTIONAL_ORDER,
          recipientMasked,
          title: localized.title,
          customerSafeMessage: localized.body,
          deliveryStatus: NotificationDeliveryStatus.QUEUED,
          providerName: 'MOCK_DISPATCHER',
          providerMessageRef: params.dedupKey,
          providerMetadataRedacted: {
            sourceModule: 'business',
            trigger: params.trigger,
            businessName: params.businessName,
            ...(params.orderNumber ? { orderNumber: params.orderNumber } : {}),
            ...(params.tierName ? { tierName: params.tierName } : {}),
          },
        },
      });

      await this.notificationQueue.enqueueDispatchNotification({
        notificationId: created.id,
        correlationId: params.correlationId,
      });
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'BusinessNotificationService',
        action: 'business_notification_enqueue_failed',
        trigger: params.trigger,
        customerId: params.customerId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }

  private buildMessage(
    language: PreferredLanguage,
    params: {
      trigger: BusinessNotificationTrigger;
      businessName: string;
      orderNumber?: string;
      tierName?: string;
      reason?: string;
    },
  ): { title: string; body: string } {
    const orderRef = params.orderNumber ?? '';
    const biz = params.businessName;

    if (language === PreferredLanguage.MARATHI) {
      switch (params.trigger) {
        case 'BUSINESS_APPLICATION_SUBMITTED':
          return {
            title: 'व्यवसाय अर्ज सादर केला',
            body: `${biz} साठी तुमचा व्यवसाय पडताळणी अर्ज पुनरावलोकनासाठी प्राप्त झाला आहे.`,
          };
        case 'BUSINESS_APPLICATION_APPROVED':
          return {
            title: 'व्यवसाय खाते मंजूर झाले',
            body: `${biz} साठी तुमचे B2B व्यवसाय खाते मंजूर झाले आहे. तुम्ही आता घाऊक खरेदी करू शकता.`,
          };
        case 'BUSINESS_APPLICATION_REJECTED':
          return {
            title: 'व्यवसाय अर्ज नाकारला',
            body: `${biz} चा अर्ज नाकारला गेला आहे${params.reason ? `: ${params.reason}` : '.'}`,
          };
        case 'BUSINESS_APPLICATION_INFO_REQUIRED':
          return {
            title: 'अतिरिक्त माहिती आवश्यक',
            body: `${biz} अर्जासाठी अतिरिक्त माहिती आवश्यक आहे${params.reason ? `: ${params.reason}` : '.'}`,
          };
        case 'BUSINESS_DOCUMENT_VERIFIED':
          return {
            title: 'व्यवसाय दस्तऐवज तपासणी पूर्ण',
            body: `${biz} साठी सादर केलेला दस्तऐवज तपासला गेला आहे.`,
          };
        case 'BUSINESS_DOCUMENT_REJECTED':
          return {
            title: 'व्यवसाय दस्तऐवज नाकारला',
            body: `${biz} दस्तऐवज नाकारला गेला आहे${params.reason ? `: ${params.reason}` : '.'}`,
          };
        case 'BUSINESS_ORDER_CREATED':
          return {
            title: `B2B ऑर्डर ${orderRef} तयार`,
            body: `तुमची B2B ऑर्डर ${orderRef} आगाऊ ऑनलाइन पेमेंटच्या प्रतीक्षेत आहे.`,
          };
        case 'BUSINESS_ACCOUNT_SUSPENDED':
          return {
            title: 'व्यवसाय खाते निलंबित',
            body: `${biz} व्यवसाय खाते तात्पुरते निलंबित केले गेले आहे.`,
          };
        case 'BUSINESS_ACCOUNT_REACTIVATED':
          return {
            title: 'व्यवसाय खाते पुन्हा सक्रिय',
            body: `${biz} व्यवसाय खाते पुन्हा सक्रिय केले गेले आहे.`,
          };
        case 'BUSINESS_PRICING_TIER_ASSIGNED':
          return {
            title: 'घाऊक किंमत स्तर नियुक्त केला',
            body: `${biz} साठी ${params.tierName ?? 'B2B'} घाऊक किंमत स्तर लागू केला आहे.`,
          };
        case 'BUSINESS_ORDER_CONFIRMED':
          return {
            title: `B2B ऑर्डर ${orderRef} निश्चित`,
            body: `तुमची व्यवसाय ऑर्डर ${orderRef} यशस्वीरित्या निश्चित झाली आहे.`,
          };
        case 'BUSINESS_PAYMENT_VERIFIED':
          return {
            title: `पेमेंट पडताळणी पूर्ण (${orderRef})`,
            body: `ऑर्डर ${orderRef} साठी आगाऊ ऑनलाइन पेमेंट यशस्वी झाले आहे.`,
          };
        case 'BUSINESS_ORDER_DISPATCHED':
          return {
            title: `B2B ऑर्डर ${orderRef} रवाना`,
            body: `तुमची व्यवसाय ऑर्डर ${orderRef} वितरणासाठी रवाना झाली आहे.`,
          };
        case 'BUSINESS_ORDER_DELIVERED':
          return {
            title: `B2B ऑर्डर ${orderRef} वितरित`,
            body: `तुमची व्यवसाय ऑर्डर ${orderRef} यशस्वीरित्या वितरित झाली आहे.`,
          };
        case 'BUSINESS_INVOICE_ISSUED':
          return {
            title: `GST बीजक जारी (${orderRef})`,
            body: `ऑर्डर ${orderRef} साठी B2B GST बीजक उपलब्ध आहे.`,
          };
      }
    }

    if (language === PreferredLanguage.HINDI) {
      switch (params.trigger) {
        case 'BUSINESS_APPLICATION_SUBMITTED':
          return {
            title: 'व्यवसाय आवेदन सबमिट किया गया',
            body: `${biz} के लिए आपका व्यवसाय सत्यापन आवेदन समीक्षा हेतु प्राप्त हो गया है।`,
          };
        case 'BUSINESS_APPLICATION_APPROVED':
          return {
            title: 'व्यवसाय खाता स्वीकृत',
            body: `${biz} के लिए आपका B2B व्यवसाय खाता स्वीकृत हो गया है। अब आप थोक खरीदारी कर सकते हैं।`,
          };
        case 'BUSINESS_APPLICATION_REJECTED':
          return {
            title: 'व्यवसाय आवेदन अस्वीकृत',
            body: `${biz} का आवेदन अस्वीकृत कर दिया गया है${params.reason ? `: ${params.reason}` : '।'}`,
          };
        case 'BUSINESS_APPLICATION_INFO_REQUIRED':
          return {
            title: 'अतिरिक्त जानकारी आवश्यक',
            body: `${biz} आवेदन के लिए अतिरिक्त जानकारी आवश्यक है${params.reason ? `: ${params.reason}` : '।'}`,
          };
        case 'BUSINESS_DOCUMENT_VERIFIED':
          return {
            title: 'व्यवसाय दस्तावेज़ सत्यापित',
            body: `${biz} के लिए आपका दस्तावेज़ समीक्षा के बाद स्वीकृत हो गया है।`,
          };
        case 'BUSINESS_DOCUMENT_REJECTED':
          return {
            title: 'व्यवसाय दस्तावेज़ अस्वीकृत',
            body: `${biz} दस्तावेज़ अस्वीकृत किया गया है${params.reason ? `: ${params.reason}` : '।'}`,
          };
        case 'BUSINESS_ORDER_CREATED':
          return {
            title: `B2B ऑर्डर ${orderRef} बनाया गया`,
            body: `आपका व्यवसाय ऑर्डर ${orderRef} अग्रिम ऑनलाइन भुगतान की प्रतीक्षा में है।`,
          };
        case 'BUSINESS_ACCOUNT_SUSPENDED':
          return {
            title: 'व्यवसाय खाता निलंबित',
            body: `${biz} व्यवसाय खाता निलंबित कर दिया गया है।`,
          };
        case 'BUSINESS_ACCOUNT_REACTIVATED':
          return {
            title: 'व्यवसाय खाता पुनः सक्रिय',
            body: `${biz} व्यवसाय खाता पुनः सक्रिय कर दिया गया है।`,
          };
        case 'BUSINESS_PRICING_TIER_ASSIGNED':
          return {
            title: 'थोक मूल्य स्तर असाइन किया गया',
            body: `${biz} के लिए ${params.tierName ?? 'B2B'} मूल्य स्तर सक्रिय किया गया है।`,
          };
        case 'BUSINESS_ORDER_CONFIRMED':
          return {
            title: `B2B ऑर्डर ${orderRef} कन्फर्म`,
            body: `आपका व्यवसाय ऑर्डर ${orderRef} सफलतापूर्वक कन्फर्म हो गया है।`,
          };
        case 'BUSINESS_PAYMENT_VERIFIED':
          return {
            title: `भुगतान सत्यापित (${orderRef})`,
            body: `ऑर्डर ${orderRef} के लिए अग्रिम ऑनलाइन भुगतान सफलतापूर्वक सत्यापित हो गया है।`,
          };
        case 'BUSINESS_ORDER_DISPATCHED':
          return {
            title: `B2B ऑर्डर ${orderRef} डिस्पैच`,
            body: `आपका व्यवसाय ऑर्डर ${orderRef} डिस्पैच कर दिया गया है।`,
          };
        case 'BUSINESS_ORDER_DELIVERED':
          return {
            title: `B2B ऑर्डर ${orderRef} डिलीवर`,
            body: `आपका व्यवसाय ऑर्डर ${orderRef} डिलीवर हो गया है।`,
          };
        case 'BUSINESS_INVOICE_ISSUED':
          return {
            title: `GST चालान जारी (${orderRef})`,
            body: `ऑर्डर ${orderRef} के लिए आपका B2B GST चालान तैयार है।`,
          };
      }
    }

    switch (params.trigger) {
      case 'BUSINESS_APPLICATION_SUBMITTED':
        return {
          title: 'Business application submitted',
          body: `Your B2B verification application for ${biz} has been submitted and is now under review.`,
        };
      case 'BUSINESS_APPLICATION_APPROVED':
        return {
          title: 'Business account approved',
          body: `Your B2B account for ${biz} has been approved. You can now access wholesale pricing and place B2B orders.`,
        };
      case 'BUSINESS_APPLICATION_REJECTED':
        return {
          title: 'Business application rejected',
          body: `Your business application for ${biz} was rejected${params.reason ? `: ${params.reason}` : '.'}`,
        };
      case 'BUSINESS_APPLICATION_INFO_REQUIRED':
        return {
          title: 'Additional business information required',
          body: `Additional information is required for your ${biz} application${params.reason ? `: ${params.reason}` : '.'}`,
        };
      case 'BUSINESS_DOCUMENT_VERIFIED':
        return {
          title: 'Business document verified',
          body: `A submitted verification document for ${biz} has been verified.`,
        };
      case 'BUSINESS_DOCUMENT_REJECTED':
        return {
          title: 'Business document rejected',
          body: `A submitted verification document for ${biz} was rejected${params.reason ? `: ${params.reason}` : '.'}`,
        };
      case 'BUSINESS_ORDER_CREATED':
        return {
          title: `Business order ${orderRef} created`,
          body: `Your B2B order ${orderRef} for ${biz} has been created and is awaiting advance online payment.`,
        };
      case 'BUSINESS_ACCOUNT_SUSPENDED':
        return {
          title: 'Business account suspended',
          body: `Your B2B business account for ${biz} has been suspended${params.reason ? `: ${params.reason}` : '.'}`,
        };
      case 'BUSINESS_ACCOUNT_REACTIVATED':
        return {
          title: 'Business account reactivated',
          body: `Your B2B business account for ${biz} has been reactivated.`,
        };
      case 'BUSINESS_PRICING_TIER_ASSIGNED':
        return {
          title: 'Wholesale pricing tier assigned',
          body: `Wholesale pricing tier ${params.tierName ?? ''} has been assigned to ${biz}.`.trim(),
        };
      case 'BUSINESS_ORDER_CONFIRMED':
        return {
          title: `Business order ${orderRef} confirmed`,
          body: `Your B2B order ${orderRef} for ${biz} has been confirmed.`,
        };
      case 'BUSINESS_PAYMENT_VERIFIED':
        return {
          title: `Advance payment verified for ${orderRef}`,
          body: `Advance online payment for B2B order ${orderRef} has been verified.`,
        };
      case 'BUSINESS_ORDER_DISPATCHED':
        return {
          title: `Business order ${orderRef} dispatched`,
          body: `Your B2B order ${orderRef} has been dispatched.`,
        };
      case 'BUSINESS_ORDER_DELIVERED':
        return {
          title: `Business order ${orderRef} delivered`,
          body: `Your B2B order ${orderRef} has been delivered.`,
        };
      case 'BUSINESS_INVOICE_ISSUED':
        return {
          title: `B2B GST invoice issued for ${orderRef}`,
          body: `Your B2B GST invoice for order ${orderRef} is ready.`,
        };
    }
  }
}
