import { createHmac } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  PreferredLanguage,
} from '../../../generated/prisma/client';
import { NotificationAccessPolicy } from '../notification-access.policy';
import { NotificationWebhookController } from '../notification-webhook.controller';
import { NotificationService } from '../notification.service';
import { DevMockNotificationProvider } from '../providers/dev-mock.providers';
import { NotificationProviderRegistry } from '../providers/notification-provider.registry';
import {
  maskEmail,
  maskMobile,
  resolveLocalizedTemplate,
} from '../providers/notification-template-renderer';
import type { NotificationChannelProvider } from '../providers/notification-provider.types';
import type { PrismaService } from '../../../database/prisma.service';
import type { NotificationRepository } from '../notification.repository';
import type { NotificationQueueService } from '../notification.queue';
import type { StructuredLoggerService } from '../../../shared/logger/structured-logger.service';

const WEBHOOK_SECRET = 'phase2-notification-webhook-secret-32+chars!!';

function makeConfig(env: 'development' | 'test' | 'production', overrides: Record<string, unknown> = {}) {
  return {
    get: (key: string) =>
      key === 'app'
        ? {
            environment: env,
            notifications: {
              emailProvider: env === 'production' ? 'UNCONFIGURED' : 'MOCK',
              smsProvider: env === 'production' ? 'UNCONFIGURED' : 'MOCK',
              whatsappProvider: env === 'production' ? 'UNCONFIGURED' : 'MOCK',
              providerTimeoutMs: 50,
              webhookSecret: WEBHOOK_SECRET,
              webhookToleranceSeconds: 300,
              ...overrides,
            },
          }
        : undefined,
  } as unknown as ConfigService;
}

describe('Phase 2 — Notification provider registry & safety', () => {
  it('blocks MOCK providers in production and defaults to UNCONFIGURED', () => {
    const prodMockConfig = makeConfig('production', { emailProvider: 'MOCK' });
    const badRegistry = new NotificationProviderRegistry(prodMockConfig);
    expect(() => badRegistry.onModuleInit()).toThrow(/MOCK EMAIL provider cannot be used in production/);

    const prodDefaultRegistry = new NotificationProviderRegistry(makeConfig('production'));
    expect(() => prodDefaultRegistry.onModuleInit()).not.toThrow();
    expect(prodDefaultRegistry.getChannelProvider('SMS').providerName).toBe('UNCONFIGURED_SMS');
  });

  it('dev mock provider accepts without marking DELIVERED and refuses production', async () => {
    const devMock = new DevMockNotificationProvider('EMAIL', 'development');
    const result = await devMock.send({
      notificationId: 'n1',
      channel: 'EMAIL',
      recipient: 'ab***@example.com',
      body: 'Hello',
    });
    expect(result.ok).toBe(true);
    expect(result.status).toBe('ACCEPTED_BY_PROVIDER');
    expect(result.isMock).toBe(true);

    const prodMock = new DevMockNotificationProvider('SMS', 'production');
    await expect(
      prodMock.send({ notificationId: 'n2', channel: 'SMS', recipient: '****1234', body: 'Hi' }),
    ).rejects.toThrow(/forbidden in production/);
  });

  it('handles provider timeouts as retryable failures', async () => {
    const registry = new NotificationProviderRegistry(makeConfig('test', { providerTimeoutMs: 25 }));
    const slowProvider: NotificationChannelProvider = {
      channel: 'EMAIL',
      providerName: 'SLOW_TEST',
      isMock: true,
      send: () => new Promise((resolve) => setTimeout(() => resolve({
        ok: true,
        status: 'SENT',
        providerName: 'SLOW_TEST',
        isMock: true,
        retryable: false,
      }), 200)),
    };
    registry.registerChannelProvider(slowProvider);
    const res = await registry.dispatch({
      notificationId: 'n-slow',
      channel: 'EMAIL',
      recipient: 'a@b.com',
      body: 'hi',
    });
    expect(res.ok).toBe(false);
    expect(res.safeErrorCode).toBe('NOTIFICATION_PROVIDER_TIMEOUT');
    expect(res.retryable).toBe(true);
  });
});

describe('Phase 2 — NotificationService delivery, idempotency, consent & callbacks', () => {
  function setupService(provider?: NotificationChannelProvider) {
    const rows = new Map<string, Record<string, unknown>>();
    const attempts: Array<Record<string, unknown>> = [];
    const audits: Array<Record<string, unknown>> = [];
    const enqueued: string[] = [];

    const tx = {
      notification: {
        findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
          Array.from(rows.values()).find((r) =>
            where.providerMessageRef
              ? r.providerMessageRef === where.providerMessageRef
              : r.idempotencyKey === where.idempotencyKey,
          ) ?? null,
        ),
        findUnique: jest.fn(async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null),
        update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const cur = rows.get(where.id)!;
          const next = { ...cur, ...data };
          rows.set(where.id, next);
          return next;
        }),
      },
      notificationDeliveryAttempt: {
        count: jest.fn(async ({ where }: { where: { notificationId: string } }) =>
          attempts.filter((a) => a.notificationId === where.notificationId).length,
        ),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          attempts.push(data);
          return data;
        }),
      },
    };

    const prisma = {
      notification: {
        ...tx.notification,
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
          const id = `notif-${rows.size + 1}`;
          const row = { id, maxRetries: 5, retryCount: 0, sentAt: null, deliveredAt: null, ...data };
          rows.set(id, row);
          return row;
        }),
      },
      customerProfile: {
        findUnique: jest.fn(async () => ({
          id: 'cust-1',
          userId: 'user-1',
          preferredLanguage: PreferredLanguage.MARATHI,
          user: { id: 'user-1', email: 'farmer@example.com', mobileNumber: '+919876543210' },
          notificationPreference: {
            transactionalInAppEnabled: true,
            transactionalSmsEnabled: true,
            transactionalEmailEnabled: true,
            transactionalWhatsappEnabled: false,
            marketingConsentGranted: false,
            marketingSmsEnabled: false,
            marketingEmailEnabled: false,
            marketingWhatsappEnabled: false,
          },
        })),
      },
      user: { findUnique: jest.fn(async () => null) },
    } as unknown as PrismaService;

    const repository = {
      runInTransaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx)),
      findNotificationById: jest.fn(async (id: string) => rows.get(id) ?? null),
      lockNotificationRowForUpdate: jest.fn(async () => undefined),
      recordAuditEvent: jest.fn(async (event: Record<string, unknown>) => {
        audits.push(event);
      }),
    } as unknown as NotificationRepository;

    const queueService = {
      enqueueDispatchNotification: jest.fn(async ({ notificationId }: { notificationId: string }) => {
        enqueued.push(notificationId);
        return true;
      }),
    } as unknown as NotificationQueueService;

    const logger = { logStructured: jest.fn() } as unknown as StructuredLoggerService;
    const registry = new NotificationProviderRegistry(makeConfig('test'));
    if (provider) {
      registry.registerChannelProvider(provider);
    }

    const service = new NotificationService(
      prisma,
      repository,
      new NotificationAccessPolicy(),
      queueService,
      logger,
      registry,
    );

    return { service, rows, attempts, audits, enqueued };
  }

  it('prevents duplicate notification creation, suppresses marketing without consent, and delivers security alerts', async () => {
    const { service, enqueued } = setupService();

    const first = await service.enqueueDomainNotification({
      idempotencyKey: 'order:1:CONFIRMED',
      customerId: 'cust-1',
      category: NotificationCategory.TRANSACTIONAL_ORDER,
      preferredChannel: NotificationChannel.EMAIL,
      sourceModule: 'orders',
      eventName: 'ORDER_CONFIRMED',
      variables: { orderNumber: 'ORD-101' },
      templates: {
        en: { title: 'Order {{orderNumber}} confirmed', body: 'Thanks!' },
        mr: { title: 'ऑर्डर {{orderNumber}} निश्चित', body: 'धन्यवाद!' },
      },
    });
    const dup = await service.enqueueDomainNotification({
      idempotencyKey: 'order:1:CONFIRMED',
      customerId: 'cust-1',
      category: NotificationCategory.TRANSACTIONAL_ORDER,
      preferredChannel: NotificationChannel.EMAIL,
      sourceModule: 'orders',
      eventName: 'ORDER_CONFIRMED',
      templates: { en: { title: 'dup', body: 'dup' } },
    });
    expect(first.created).toBe(true);
    expect(dup.created).toBe(false);
    expect(enqueued).toHaveLength(1);

    const promo = await service.enqueueDomainNotification({
      idempotencyKey: 'promo:1',
      customerId: 'cust-1',
      category: NotificationCategory.MARKETING,
      preferredChannel: NotificationChannel.EMAIL,
      sourceModule: 'promotions',
      eventName: 'PROMO_OFFER',
      templates: { en: { title: 'Offer', body: 'Sale!' } },
    });
    expect(promo.suppressed).toBe(true);
    expect(enqueued).toHaveLength(1);

    const security = await service.enqueueDomainNotification({
      idempotencyKey: 'auth:sec:1',
      customerId: 'cust-1',
      category: NotificationCategory.TRANSACTIONAL_SECURITY,
      preferredChannel: NotificationChannel.SMS,
      isSensitive: true,
      sourceModule: 'auth',
      eventName: 'SESSION_REUSE_DETECTED',
      templates: { en: { title: 'Security Alert', body: 'Sensitive details' } },
    });
    expect(security.suppressed).toBe(false);
    expect(enqueued).toHaveLength(2);
  });

  it('marks external channel ACCEPTED_BY_PROVIDER (not DELIVERED), skips duplicate worker runs, and updates via callback without downgrading', async () => {
    const { service, rows, attempts } = setupService();
    const enq = await service.enqueueDomainNotification({
      idempotencyKey: 'order:2:DISPATCHED',
      customerId: 'cust-1',
      category: NotificationCategory.TRANSACTIONAL_ORDER,
      preferredChannel: NotificationChannel.EMAIL,
      sourceModule: 'orders',
      eventName: 'ORDER_DISPATCHED',
      templates: { en: { title: 'Dispatched', body: 'On the way' } },
    });

    const firstRun = await service.processNotificationDeliveryJob(enq.notificationId!);
    expect(firstRun.processed).toBe(true);
    expect(firstRun.status).toBe(NotificationDeliveryStatus.ACCEPTED_BY_PROVIDER);
    expect(rows.get(enq.notificationId!)!.isMockDelivery).toBe(true);
    expect(attempts).toHaveLength(1);

    // Second worker run is strictly idempotent.
    const secondRun = await service.processNotificationDeliveryJob(enq.notificationId!);
    expect(secondRun.processed).toBe(false);
    expect(attempts).toHaveLength(1);

    const ref = String(rows.get(enq.notificationId!)!.providerMessageRef);
    const cbDelivered = await service.processDeliveryCallback({
      providerName: 'EMAIL',
      providerMessageRef: ref,
      status: 'DELIVERED',
    });
    expect(cbDelivered.updated).toBe(true);
    expect(cbDelivered.status).toBe(NotificationDeliveryStatus.DELIVERED);

    // Terminal DELIVERED status must never be downgraded.
    const cbDowngrade = await service.processDeliveryCallback({
      providerName: 'EMAIL',
      providerMessageRef: ref,
      status: 'SENT',
    });
    expect(cbDowngrade.updated).toBe(false);
    expect(cbDowngrade.status).toBe(NotificationDeliveryStatus.DELIVERED);
  });

  it('localizes EN/MR/HI with EN fallback and masks contact details', () => {
    const msg = resolveLocalizedTemplate(
      { en: { title: 'Hello {{name}}', body: 'Body' }, hi: { title: 'नमस्ते {{name}}', body: 'संदेश' } },
      PreferredLanguage.MARATHI,
      { name: 'Asha' },
    );
    expect(msg.locale).toBe('en');
    expect(msg.title).toBe('Hello Asha');
    expect(maskEmail('farmer@example.com')).toBe('fa***@example.com');
    expect(maskMobile('+919876543210')).toBe('*********3210');
  });
});

describe('Phase 2 — NotificationWebhookController signature verification', () => {
  it('accepts valid HMAC signature and rejects invalid signature or expired timestamp', async () => {
    const mockService = {
      processDeliveryCallback: jest.fn(async () => ({
        updated: true,
        status: NotificationDeliveryStatus.DELIVERED,
      })),
    } as unknown as NotificationService;

    const controller = new NotificationWebhookController(mockService, makeConfig('production'));
    const body = { providerMessageRef: 'msg_123', status: 'DELIVERED' as const };
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', WEBHOOK_SECRET)
      .update(`${ts}.${JSON.stringify(body)}`)
      .digest('hex');

    await expect(
      controller.handleDeliveryCallback('sms', body, sig, ts, 'req-1'),
    ).resolves.toMatchObject({ updated: true });

    await expect(
      controller.handleDeliveryCallback('sms', body, 'bad-sig', ts, 'req-2'),
    ).rejects.toMatchObject({ errorCode: 'NOTIFICATION_WEBHOOK_SIGNATURE_INVALID' });

    const oldTs = String(Math.floor(Date.now() / 1000) - 999);
    await expect(
      controller.handleDeliveryCallback('sms', body, sig, oldTs, 'req-3'),
    ).rejects.toMatchObject({ errorCode: 'NOTIFICATION_WEBHOOK_TIMESTAMP_EXPIRED' });
  });
});
