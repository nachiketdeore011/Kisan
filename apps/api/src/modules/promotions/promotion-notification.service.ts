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

export type PromotionNotificationTrigger =
  | 'COUPON_APPLIED'
  | 'COUPON_REMOVED'
  | 'PROMOTION_APPLIED_AT_CHECKOUT'
  | 'PROMOTION_CAMPAIGN_ANNOUNCEMENT';

@Injectable()
export class PromotionNotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationQueue: NotificationQueueService,
    private readonly logger: StructuredLoggerService,
  ) {}

  async notifyTransactionalPromotionEvent(params: {
    trigger: Exclude<PromotionNotificationTrigger, 'PROMOTION_CAMPAIGN_ANNOUNCEMENT'>;
    dedupKey: string;
    customerId: string;
    couponCode?: string;
    orderId?: string;
    orderNumber?: string;
    savingsRupees?: string;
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
      if (existing) return;

      const customer = await this.prisma.customerProfile.findUnique({
        where: { id: params.customerId },
        include: { user: { select: { id: true } } },
      });
      if (!customer) return;

      const msg = this.buildMessage(customer.preferredLanguage, params);
      const created = await this.prisma.notification.create({
        data: {
          customerId: customer.id,
          userId: customer.user.id,
          orderId: params.orderId ?? null,
          channel: NotificationChannel.IN_APP,
          category: NotificationCategory.TRANSACTIONAL_ORDER,
          recipientMasked: 'Account In-App',
          title: msg.title,
          customerSafeMessage: msg.body,
          containsSensitiveData: false,
          deliveryStatus: NotificationDeliveryStatus.QUEUED,
          providerName: 'IN_APP_PROMOTIONS',
          providerMessageRef: params.dedupKey,
        },
      });

      await this.notificationQueue.enqueueDispatchNotification({
        notificationId: created.id,
        correlationId: params.correlationId,
      });
    } catch (error) {
      this.logger.logStructured('warn', {
        context: 'PromotionNotificationService',
        action: 'notify_transactional_failed',
        trigger: params.trigger,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }

  async notifyConsentedMarketingCampaign(params: {
    campaignId: string;
    campaignName: string;
    customerDescription: string;
    applicableLanguages: PreferredLanguage[];
    correlationId?: string;
  }): Promise<{ queuedCount: number; skippedNoConsentCount: number }> {
    let queuedCount = 0;
    let skippedNoConsentCount = 0;

    const preferences = await this.prisma.notificationPreference.findMany({
      include: {
        customer: {
          include: { user: { select: { id: true } } },
        },
      },
    });

    for (const pref of preferences) {
      if (!pref.marketingConsentGranted || !pref.marketingEmailEnabled) {
        skippedNoConsentCount += 1;
        continue;
      }

      if (
        params.applicableLanguages.length > 0 &&
        !params.applicableLanguages.includes(pref.customer.preferredLanguage)
      ) {
        continue;
      }

      const dedupKey = `promo_campaign_announce_${params.campaignId}_${pref.customerId}`;
      const existing = await this.prisma.notification.findFirst({
        where: { customerId: pref.customerId, providerMessageRef: dedupKey },
        select: { id: true },
      });
      if (existing) continue;

      const created = await this.prisma.notification.create({
        data: {
          customerId: pref.customerId,
          userId: pref.customer.user.id,
          channel: NotificationChannel.EMAIL,
          category: NotificationCategory.MARKETING,
          recipientMasked: 'Consented Customer',
          title: params.campaignName,
          customerSafeMessage: params.customerDescription,
          containsSensitiveData: false,
          deliveryStatus: NotificationDeliveryStatus.QUEUED,
          providerName: 'MARKETING_PROMOTIONS',
          providerMessageRef: dedupKey,
        },
      });

      await this.notificationQueue.enqueueDispatchNotification({
        notificationId: created.id,
        correlationId: params.correlationId,
      });
      queuedCount += 1;
    }

    return { queuedCount, skippedNoConsentCount };
  }

  private buildMessage(
    lang: PreferredLanguage,
    params: {
      trigger: Exclude<PromotionNotificationTrigger, 'PROMOTION_CAMPAIGN_ANNOUNCEMENT'>;
      couponCode?: string;
      orderNumber?: string;
      savingsRupees?: string;
    },
  ): { title: string; body: string } {
    const code = params.couponCode ?? '';
    const savings = params.savingsRupees ?? '0.00';

    if (lang === PreferredLanguage.MARATHI) {
      switch (params.trigger) {
        case 'COUPON_APPLIED':
          return {
            title: 'कूपन लागू झाले',
            body: `कूपन ${code} यशस्वीरित्या लागू झाले. अंदाजे बचत: ₹${savings}.`,
          };
        case 'COUPON_REMOVED':
          return {
            title: 'कूपन काढले गेले',
            body: `तुमच्या कार्टमधून कूपन ${code} काढण्यात आले आहे.`,
          };
        case 'PROMOTION_APPLIED_AT_CHECKOUT':
          return {
            title: 'ऑर्डर सवलत लागू',
            body: `ऑर्डर ${params.orderNumber ?? ''} वर ₹${savings} सवलत लागू झाली आहे.`,
          };
      }
    }

    if (lang === PreferredLanguage.HINDI) {
      switch (params.trigger) {
        case 'COUPON_APPLIED':
          return {
            title: 'कूपन लागू किया गया',
            body: `कूपन ${code} सफलतापूर्वक लागू हुआ। अनुमानित बचत: ₹${savings}।`,
          };
        case 'COUPON_REMOVED':
          return {
            title: 'कूपन हटाया गया',
            body: `आपके कार्ट से कूपन ${code} हटा दिया गया है।`,
          };
        case 'PROMOTION_APPLIED_AT_CHECKOUT':
          return {
            title: 'ऑर्डर छूट लागू हुई',
            body: `ऑर्डर ${params.orderNumber ?? ''} पर ₹${savings} की छूट लागू की गई है।`,
          };
      }
    }

    switch (params.trigger) {
      case 'COUPON_APPLIED':
        return {
          title: 'Coupon applied to cart',
          body: `Coupon ${code} has been applied. Estimated savings: INR ${savings}.`,
        };
      case 'COUPON_REMOVED':
        return {
          title: 'Coupon removed from cart',
          body: `Coupon ${code} has been removed from your cart.`,
        };
      case 'PROMOTION_APPLIED_AT_CHECKOUT':
        return {
          title: 'Promotional discount applied at checkout',
          body: `Order ${params.orderNumber ?? ''} includes total promotional savings of INR ${savings}.`,
        };
    }
  }
}
