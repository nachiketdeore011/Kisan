import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { NotificationCategory, NotificationChannel } from '../../generated/prisma/client';
import { NotificationService } from './notification.service';

@Injectable()
export class DomainNotificationEventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationService: NotificationService,
  ) {}

  async emitAuthSecurityAlert(params: {
    userId: string;
    eventType: 'LOGIN_SUCCEEDED' | 'SESSION_REUSE_DETECTED' | 'LOGOUT_ALL';
    eventRef: string;
    correlationId?: string;
  }): Promise<void> {
    const customer = await this.prisma.customerProfile.findUnique({
      where: { userId: params.userId },
      select: { id: true },
    });

    const templates =
      params.eventType === 'SESSION_REUSE_DETECTED'
        ? {
            en: {
              title: 'Security Alert: Session Revoked',
              body: 'A suspicious session refresh was detected and all related sessions were revoked.',
            },
            mr: {
              title: 'सुरक्षा सूचना: सत्र रद्द केले',
              body: 'संशयास्पद सत्र रीफ्रेश आढळल्याने संबंधित सर्व सत्रे रद्द करण्यात आली आहेत.',
            },
            hi: {
              title: 'सुरक्षा अलर्ट: सत्र रद्द किया गया',
              body: 'संदिग्ध सत्र रीफ्रेश का पता चलने पर सभी संबंधित सत्र रद्द कर दिए गए हैं।',
            },
          }
        : params.eventType === 'LOGOUT_ALL'
          ? {
              en: {
                title: 'Security Notice: Signed Out Everywhere',
                body: 'All active sessions on your account were signed out.',
              },
              mr: {
                title: 'सुरक्षा सूचना: सर्व डिव्हाइसवरून लॉगआउट',
                body: 'तुमच्या खात्यावरील सर्व सक्रिय सत्रे बंद करण्यात आली आहेत.',
              },
              hi: {
                title: 'सुरक्षा सूचना: सभी डिवाइस से लॉगआउट',
                body: 'आपके खाते के सभी सक्रिय सत्र बंद कर दिए गए हैं।',
              },
            }
          : {
              en: {
                title: 'Security Notice: New Sign-In',
                body: 'Your account was signed in.',
              },
              mr: {
                title: 'सुरक्षा सूचना: नवीन लॉगिन',
                body: 'तुमच्या खात्यात नवीन लॉगिन झाले आहे.',
              },
              hi: {
                title: 'सुरक्षा सूचना: नया लॉगिन',
                body: 'आपके खाते में नया लॉगिन हुआ है।',
              },
            };

    await this.notificationService.enqueueDomainNotification({
      idempotencyKey: `auth:${params.eventType}:${params.userId}:${params.eventRef}`,
      customerId: customer?.id ?? null,
      userId: params.userId,
      category: NotificationCategory.TRANSACTIONAL_SECURITY,
      preferredChannel: NotificationChannel.IN_APP,
      isSensitive: true,
      sourceModule: 'auth',
      eventName: params.eventType,
      correlationId: params.correlationId,
      templates,
    });
  }

  async emitOrderStatusEvent(params: {
    orderId: string;
    orderNumber: string;
    customerId: string | null;
    status: string;
    reason?: string;
    correlationId?: string;
  }): Promise<void> {
    if (!params.customerId) {
      return;
    }

    const label = params.status.replace(/_/g, ' ').toLowerCase();
    await this.notificationService.enqueueDomainNotification({
      idempotencyKey: `order:${params.orderId}:status:${params.status}`,
      customerId: params.customerId,
      orderId: params.orderId,
      category: NotificationCategory.TRANSACTIONAL_ORDER,
      preferredChannel: NotificationChannel.IN_APP,
      sourceModule: 'orders',
      eventName: `ORDER_${params.status}`,
      correlationId: params.correlationId,
      variables: { orderNumber: params.orderNumber, status: label, reason: params.reason ?? '' },
      templates: {
        en: {
          title: 'Order {{orderNumber}} update',
          body: 'Your order {{orderNumber}} is now {{status}}.',
        },
        mr: {
          title: 'ऑर्डर {{orderNumber}} अद्यतन',
          body: 'तुमची ऑर्डर {{orderNumber}} आता {{status}} स्थितीत आहे.',
        },
        hi: {
          title: 'ऑर्डर {{orderNumber}} अपडेट',
          body: 'आपका ऑर्डर {{orderNumber}} अब {{status}} स्थिति में है।',
        },
      },
    });
  }

  async emitPaymentEvent(params: {
    paymentId: string;
    orderId: string;
    eventType: 'PAYMENT_SUCCEEDED' | 'PAYMENT_FAILED';
    amountPaise?: number;
    correlationId?: string;
  }): Promise<void> {
    const order = await this.prisma.customerOrder.findUnique({
      where: { id: params.orderId },
      select: { id: true, orderNumber: true, customerId: true },
    });
    if (!order?.customerId) {
      return;
    }

    const isSuccess = params.eventType === 'PAYMENT_SUCCEEDED';
    await this.notificationService.enqueueDomainNotification({
      idempotencyKey: `payment:${params.paymentId}:${params.eventType}`,
      customerId: order.customerId,
      orderId: order.id,
      category: NotificationCategory.TRANSACTIONAL_PAYMENT,
      preferredChannel: NotificationChannel.IN_APP,
      sourceModule: 'payments',
      eventName: params.eventType,
      correlationId: params.correlationId,
      variables: {
        orderNumber: order.orderNumber,
        amountRupees: params.amountPaise !== undefined ? (params.amountPaise / 100).toFixed(2) : '',
      },
      templates: isSuccess
        ? {
            en: {
              title: 'Payment confirmed for {{orderNumber}}',
              body: 'We received your payment for order {{orderNumber}}.',
            },
            mr: {
              title: '{{orderNumber}} साठी पेमेंट प्राप्त',
              body: 'ऑर्डर {{orderNumber}} चे पेमेंट यशस्वीरित्या पूर्ण झाले आहे.',
            },
            hi: {
              title: '{{orderNumber}} का भुगतान सफल',
              body: 'ऑर्डर {{orderNumber}} का भुगतान प्राप्त हो गया है।',
            },
          }
        : {
            en: {
              title: 'Payment unsuccessful for {{orderNumber}}',
              body: 'Payment for order {{orderNumber}} could not be completed. Please try again.',
            },
            mr: {
              title: '{{orderNumber}} साठी पेमेंट अयशस्वी',
              body: 'ऑर्डर {{orderNumber}} चे पेमेंट पूर्ण होऊ शकले नाही. कृपया पुन्हा प्रयत्न करा.',
            },
            hi: {
              title: '{{orderNumber}} का भुगतान असफल',
              body: 'ऑर्डर {{orderNumber}} का भुगतान पूरा नहीं हो सका। कृपया पुनः प्रयास करें।',
            },
          },
    });
  }

  async emitRefundEvent(params: {
    refundId: string;
    orderId: string;
    eventType: 'REFUND_INITIATED' | 'REFUND_COMPLETED' | 'REFUND_FAILED';
    correlationId?: string;
  }): Promise<void> {
    const order = await this.prisma.customerOrder.findUnique({
      where: { id: params.orderId },
      select: { id: true, orderNumber: true, customerId: true },
    });
    if (!order?.customerId) {
      return;
    }

    const templates =
      params.eventType === 'REFUND_COMPLETED'
        ? {
            en: {
              title: 'Refund processed for {{orderNumber}}',
              body: 'Your refund for order {{orderNumber}} has been processed.',
            },
            mr: {
              title: '{{orderNumber}} चा परतावा पूर्ण',
              body: 'ऑर्डर {{orderNumber}} चा परतावा यशस्वीरित्या पूर्ण झाला आहे.',
            },
            hi: {
              title: '{{orderNumber}} का रिफंड पूरा',
              body: 'ऑर्डर {{orderNumber}} का रिफंड प्रोसेस हो गया है।',
            },
          }
        : params.eventType === 'REFUND_FAILED'
          ? {
              en: {
                title: 'Refund delayed for {{orderNumber}}',
                body: 'We could not complete your refund for order {{orderNumber}}. Our team is reviewing it.',
              },
              mr: {
                title: '{{orderNumber}} चा परतावा प्रलंबित',
                body: 'ऑर्डर {{orderNumber}} चा परतावा पूर्ण होऊ शकला नाही. आमची टीम तपास करत आहे.',
              },
              hi: {
                title: '{{orderNumber}} का रिफंड लंबित',
                body: 'ऑर्डर {{orderNumber}} का रिफंड पूरा नहीं हो सका। हमारी टीम इसकी जांच कर रही है।',
              },
            }
          : {
              en: {
                title: 'Refund initiated for {{orderNumber}}',
                body: 'A refund request has been initiated for order {{orderNumber}}.',
              },
              mr: {
                title: '{{orderNumber}} साठी परतावा सुरू',
                body: 'ऑर्डर {{orderNumber}} साठी परतावा प्रक्रिया सुरू करण्यात आली आहे.',
              },
              hi: {
                title: '{{orderNumber}} के लिए रिफंड शुरू',
                body: 'ऑर्डर {{orderNumber}} के लिए रिफंड प्रक्रिया शुरू की गई है।',
              },
            };

    await this.notificationService.enqueueDomainNotification({
      idempotencyKey: `refund:${params.refundId}:${params.eventType}`,
      customerId: order.customerId,
      orderId: order.id,
      category: NotificationCategory.TRANSACTIONAL_PAYMENT,
      preferredChannel: NotificationChannel.IN_APP,
      sourceModule: 'refunds',
      eventName: params.eventType,
      correlationId: params.correlationId,
      variables: { orderNumber: order.orderNumber },
      templates,
    });
  }

  async emitInvoiceIssuedEvent(params: {
    invoiceId: string;
    invoiceNumber: string;
    orderId: string;
    customerId?: string | null;
    correlationId?: string;
  }): Promise<void> {
    const customerId =
      params.customerId !== undefined
        ? params.customerId
        : (
            await this.prisma.customerOrder.findUnique({
              where: { id: params.orderId },
              select: { customerId: true },
            })
          )?.customerId ?? null;
    if (!customerId) {
      return;
    }

    await this.notificationService.enqueueDomainNotification({
      idempotencyKey: `invoice:${params.invoiceId}:ISSUED`,
      customerId,
      orderId: params.orderId,
      category: NotificationCategory.TRANSACTIONAL_ORDER,
      preferredChannel: NotificationChannel.IN_APP,
      sourceModule: 'invoices',
      eventName: 'INVOICE_ISSUED',
      correlationId: params.correlationId,
      variables: { invoiceNumber: params.invoiceNumber },
      templates: {
        en: {
          title: 'GST Invoice {{invoiceNumber}} ready',
          body: 'Your GST invoice {{invoiceNumber}} has been issued and is available in your order details.',
        },
        mr: {
          title: 'GST बीजक {{invoiceNumber}} तयार',
          body: 'तुमचे GST बीजक {{invoiceNumber}} जारी झाले असून ऑर्डर तपशीलात उपलब्ध आहे.',
        },
        hi: {
          title: 'GST चालान {{invoiceNumber}} तैयार',
          body: 'आपका GST चालान {{invoiceNumber}} जारी हो गया है और ऑर्डर विवरण में उपलब्ध है।',
        },
      },
    });
  }

  async emitCreditNoteIssuedEvent(params: {
    creditNoteId: string;
    creditNoteNumber: string;
    orderId: string;
    customerId?: string | null;
    correlationId?: string;
  }): Promise<void> {
    const customerId =
      params.customerId !== undefined
        ? params.customerId
        : (
            await this.prisma.customerOrder.findUnique({
              where: { id: params.orderId },
              select: { customerId: true },
            })
          )?.customerId ?? null;
    if (!customerId) {
      return;
    }

    await this.notificationService.enqueueDomainNotification({
      idempotencyKey: `credit-note:${params.creditNoteId}:ISSUED`,
      customerId,
      orderId: params.orderId,
      category: NotificationCategory.TRANSACTIONAL_PAYMENT,
      preferredChannel: NotificationChannel.IN_APP,
      sourceModule: 'credit-notes',
      eventName: 'CREDIT_NOTE_ISSUED',
      correlationId: params.correlationId,
      variables: { creditNoteNumber: params.creditNoteNumber },
      templates: {
        en: {
          title: 'Credit Note {{creditNoteNumber}} issued',
          body: 'GST credit note {{creditNoteNumber}} has been issued for your order.',
        },
        mr: {
          title: 'क्रेडिट नोट {{creditNoteNumber}} जारी',
          body: 'तुमच्या ऑर्डरसाठी GST क्रेडिट नोट {{creditNoteNumber}} जारी करण्यात आली आहे.',
        },
        hi: {
          title: 'क्रेडिट नोट {{creditNoteNumber}} जारी',
          body: 'आपके ऑर्डर के लिए GST क्रेडिट नोट {{creditNoteNumber}} जारी किया गया है।',
        },
      },
    });
  }
}
