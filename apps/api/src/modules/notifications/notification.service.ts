import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import {
  ConsentStatus,
  ConsentType,
  NotificationAuditEventType,
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  OrderStatusActorType,
  Prisma,
  type Notification,
  type NotificationPreference,
  type NotificationTemplate,
} from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import { NotificationAccessPolicy } from './notification-access.policy';
import { NOTIFICATION_ERROR_CODES, NotificationException } from './notification-errors';
import { NotificationQueueService } from './notification.queue';
import { NotificationRepository, type NotificationWithAttempts } from './notification.repository';
import { NotificationProviderRegistry } from './providers/notification-provider.registry';
import {
  type LocalizedMessage,
  type NotificationLocale,
  maskEmail,
  maskMobile,
  resolveLocalizedTemplate,
} from './providers/notification-template-renderer';
import type {
  AdminNotificationDetailResponseDto,
  AdminNotificationListResponseDto,
  AdminNotificationSummaryResponseDto,
  CreateNotificationTemplateDto,
  CustomerNotificationItemResponseDto,
  CustomerNotificationListResponseDto,
  CustomerNotificationPreferencesResponseDto,
  CustomerPreferencesQueryDto,
  ListAdminNotificationsQueryDto,
  ListCustomerNotificationsQueryDto,
  MarkNotificationReadResponseDto,
  NotificationTemplateResponseDto,
  RetryNotificationDto,
  RetryNotificationResponseDto,
  UpdateCustomerPreferencesDto,
  UpdateNotificationTemplateDto,
} from './dto/notification.dto';

const SENSITIVE_KEY_PATTERN =
  /(secret|token|password|otp|pin|credential|authorization|apiKey|privateKey)/i;
const SENSITIVE_TEXT_PATTERN = /(otp|pin|password|bearer|token|secret)/i;

@Injectable()
export class NotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repository: NotificationRepository,
    private readonly accessPolicy: NotificationAccessPolicy,
    private readonly queueService: NotificationQueueService,
    private readonly logger: StructuredLoggerService,
    @Optional() private readonly providerRegistry?: NotificationProviderRegistry,
  ) {}

  async getCustomerPreferences(
    actor: AuthenticatedActor,
    query: CustomerPreferencesQueryDto,
  ): Promise<CustomerNotificationPreferencesResponseDto> {
    this.accessPolicy.assertCanRetrieveOwnPreferences(actor, query.customerId);

    const customer = await this.repository.findCustomerWithPreferences(actor.customerId);
    if (!customer) {
      throw new NotificationException(
        HttpStatus.NOT_FOUND,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PREFERENCES_NOT_FOUND,
        'Notification preferences could not be found',
      );
    }

    if (!customer.notificationPreference) {
      throw new NotificationException(
        HttpStatus.NOT_FOUND,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PREFERENCES_NOT_FOUND,
        'Notification preferences could not be found',
      );
    }

    return this.toPreferencesDto(customer.notificationPreference);
  }

  async updateCustomerPreferences(
    actor: AuthenticatedActor,
    dto: UpdateCustomerPreferencesDto,
    correlationId?: string,
  ): Promise<CustomerNotificationPreferencesResponseDto> {
    this.accessPolicy.assertCanUpdateOwnPreferences(actor, dto.customerId);

    const hasMarketingChange =
      dto.marketingConsentGranted !== undefined ||
      dto.marketingSmsEnabled !== undefined ||
      dto.marketingEmailEnabled !== undefined ||
      dto.marketingWhatsappEnabled !== undefined;

    const updatedPref = await this.repository.runInTransaction(async (tx) => {
      const customer = await this.repository.findCustomerWithPreferences(actor.customerId, tx);
      if (!customer) {
        throw new NotificationException(
          HttpStatus.NOT_FOUND,
          NOTIFICATION_ERROR_CODES.NOTIFICATION_PREFERENCES_NOT_FOUND,
          'Notification preferences could not be found',
        );
      }

      const existingPref = customer.notificationPreference;
      const isLocked = existingPref?.marketingConsentLocked ?? false;

      this.accessPolicy.assertMarketingConsentChangeAuthorized({
        hasMarketingConsentChange: hasMarketingChange,
        accountStatus: customer.user.accountStatus,
        marketingConsentLocked: isLocked,
        consentSource: dto.consentSource,
      });

      const resolvedConsentGranted =
        dto.marketingConsentGranted ?? existingPref?.marketingConsentGranted ?? false;

      if (
        !resolvedConsentGranted &&
        (dto.marketingSmsEnabled === true ||
          dto.marketingEmailEnabled === true ||
          dto.marketingWhatsappEnabled === true)
      ) {
        throw new NotificationException(
          HttpStatus.FORBIDDEN,
          NOTIFICATION_ERROR_CODES.NOTIFICATION_CONSENT_UPDATE_DENIED,
          'The requested consent change cannot be applied to this account',
        );
      }

      const now = new Date();
      const normalizedSource = (dto.consentSource ?? 'CUSTOMER_PREFERENCE_CENTER')
        .trim()
        .toUpperCase();

      const nextMarketingSms = resolvedConsentGranted
        ? (dto.marketingSmsEnabled ?? existingPref?.marketingSmsEnabled ?? false)
        : false;
      const nextMarketingEmail = resolvedConsentGranted
        ? (dto.marketingEmailEnabled ?? existingPref?.marketingEmailEnabled ?? false)
        : false;
      const nextMarketingWhatsapp = resolvedConsentGranted
        ? (dto.marketingWhatsappEnabled ?? existingPref?.marketingWhatsappEnabled ?? false)
        : false;

      const saved = await tx.notificationPreference.upsert({
        where: { customerId: actor.customerId },
        create: {
          customerId: actor.customerId,
          transactionalInAppEnabled: dto.transactionalInAppEnabled ?? true,
          transactionalSmsEnabled: dto.transactionalSmsEnabled ?? true,
          transactionalEmailEnabled: dto.transactionalEmailEnabled ?? true,
          transactionalWhatsappEnabled: dto.transactionalWhatsappEnabled ?? false,
          marketingConsentGranted: resolvedConsentGranted,
          marketingSmsEnabled: nextMarketingSms,
          marketingEmailEnabled: nextMarketingEmail,
          marketingWhatsappEnabled: nextMarketingWhatsapp,
          ...(hasMarketingChange
            ? {
                lastConsentSource: normalizedSource,
                lastConsentUpdatedByUserId: actor.userId,
                lastConsentUpdatedAt: now,
              }
            : {}),
        },
        update: {
          ...(dto.transactionalInAppEnabled !== undefined
            ? { transactionalInAppEnabled: dto.transactionalInAppEnabled }
            : {}),
          ...(dto.transactionalSmsEnabled !== undefined
            ? { transactionalSmsEnabled: dto.transactionalSmsEnabled }
            : {}),
          ...(dto.transactionalEmailEnabled !== undefined
            ? { transactionalEmailEnabled: dto.transactionalEmailEnabled }
            : {}),
          ...(dto.transactionalWhatsappEnabled !== undefined
            ? { transactionalWhatsappEnabled: dto.transactionalWhatsappEnabled }
            : {}),
          ...(hasMarketingChange
            ? {
                marketingConsentGranted: resolvedConsentGranted,
                marketingSmsEnabled: nextMarketingSms,
                marketingEmailEnabled: nextMarketingEmail,
                marketingWhatsappEnabled: nextMarketingWhatsapp,
                lastConsentSource: normalizedSource,
                lastConsentUpdatedByUserId: actor.userId,
                lastConsentUpdatedAt: now,
              }
            : {}),
        },
      });

      if (hasMarketingChange) {
        await tx.consentRecord.create({
          data: {
            userId: actor.userId,
            consentType: ConsentType.MARKETING_COMMUNICATIONS,
            purpose: 'Marketing notifications across SMS, email, and WhatsApp',
            status: resolvedConsentGranted ? ConsentStatus.GRANTED : ConsentStatus.WITHDRAWN,
            policyVersion: '2026-12',
            source: normalizedSource,
            recordedAt: now,
          },
        });
      }

      await this.repository.recordAuditEvent(
        {
          preferenceId: saved.id,
          customerId: actor.customerId,
          eventType: hasMarketingChange
            ? resolvedConsentGranted
              ? NotificationAuditEventType.MARKETING_CONSENT_GRANTED
              : NotificationAuditEventType.MARKETING_CONSENT_WITHDRAWN
            : NotificationAuditEventType.PREFERENCES_UPDATED,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          reason: hasMarketingChange
            ? `Marketing consent updated via ${normalizedSource}`
            : 'Transactional channel preferences updated',
          correlationId: correlationId ?? null,
          metadata: {
            marketingConsentGranted: saved.marketingConsentGranted,
            consentSource: hasMarketingChange ? normalizedSource : null,
          },
        },
        tx,
      );

      return saved;
    });

    return this.toPreferencesDto(updatedPref);
  }

  async listCustomerNotifications(
    actor: AuthenticatedActor,
    query: ListCustomerNotificationsQueryDto,
  ): Promise<CustomerNotificationListResponseDto> {
    const requestedTarget = query.customerId ?? query.recipientId;
    this.accessPolicy.assertCanListOwnNotifications(actor, requestedTarget);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { items, total } = await this.repository.listCustomerNotifications({
      customerId: actor.customerId,
      page,
      limit,
      channel: query.channel,
      category: query.category,
      isRead: query.isRead,
    });

    return {
      items: items.map((item) => this.toCustomerItemDto(item)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getCustomerNotificationDetails(
    actor: AuthenticatedActor,
    notificationId: string,
  ): Promise<CustomerNotificationItemResponseDto> {
    this.accessPolicy.assertCanRetrieveOwnNotificationDetails(actor);

    const notification = await this.repository.findNotificationById(notificationId);
    this.accessPolicy.assertCustomerOwnsNotification(actor, notification);

    return this.toCustomerItemDto(notification);
  }

  async markCustomerNotificationRead(
    actor: AuthenticatedActor,
    notificationId: string,
    correlationId?: string,
  ): Promise<MarkNotificationReadResponseDto> {
    this.accessPolicy.assertCanMarkOwnNotificationRead(actor);

    const updated = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findNotificationById(notificationId, tx);
      this.accessPolicy.assertCustomerOwnsNotification(actor, existing);

      await this.repository.lockNotificationRowForUpdate(existing.id, tx);
      const locked = await this.repository.findNotificationById(notificationId, tx);
      this.accessPolicy.assertCustomerOwnsNotification(actor, locked);

      if (locked.isRead && locked.readAt) {
        return locked;
      }

      const now = new Date();
      // Only marks read state; never modifies deliveryStatus, sentAt, deliveredAt, or failedAt
      const saved = await tx.notification.update({
        where: { id: locked.id },
        data: {
          isRead: true,
          readAt: now,
        },
      });

      await this.repository.recordAuditEvent(
        {
          notificationId: saved.id,
          customerId: saved.customerId,
          eventType: NotificationAuditEventType.NOTIFICATION_READ,
          actorType: OrderStatusActorType.CUSTOMER,
          actorUserId: actor.userId,
          correlationId: correlationId ?? null,
        },
        tx,
      );

      return saved;
    });

    return {
      notificationId: updated.id,
      isRead: updated.isRead,
      readAt: (updated.readAt ?? new Date()).toISOString(),
      deliveryStatus: updated.deliveryStatus,
    };
  }

  async getAdminNotificationById(
    actor: AuthenticatedActor,
    notificationId: string,
  ): Promise<AdminNotificationDetailResponseDto> {
    this.accessPolicy.assertCanInspectAdminNotification(actor);

    const permittedCategories = this.accessPolicy.resolvePermittedAdminCategories(actor);
    const notification = await this.repository.findNotificationWithAttemptsById(notificationId);
    if (!notification || !permittedCategories.includes(notification.category)) {
      throw new NotificationException(
        HttpStatus.NOT_FOUND,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
        'The requested notification could not be found',
      );
    }

    return this.toAdminDetailDto(notification);
  }

  async listAdminNotifications(
    actor: AuthenticatedActor,
    query: ListAdminNotificationsQueryDto,
  ): Promise<AdminNotificationListResponseDto> {
    this.accessPolicy.assertCanListAdminNotifications(actor);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const permittedCategories = this.accessPolicy.resolvePermittedAdminCategories(actor);

    const { items, total } = await this.repository.listAdminNotifications({
      page,
      limit,
      permittedCategories,
      customerId: query.customerId,
      orderId: query.orderId,
      channel: query.channel,
      category: query.category,
      deliveryStatus: query.deliveryStatus,
    });

    return {
      items: items.map((item) => this.toAdminSummaryDto(item)),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async retryAdminNotification(
    actor: AuthenticatedActor,
    notificationId: string,
    dto: RetryNotificationDto,
    correlationId?: string,
  ): Promise<RetryNotificationResponseDto> {
    this.accessPolicy.assertCanRetryAdminNotification(actor);

    const reason = dto.reason?.trim() || 'Administrative retry requested';

    const updated = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findNotificationById(notificationId, tx);
      if (!existing) {
        throw new NotificationException(
          HttpStatus.NOT_FOUND,
          NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
          'The requested notification could not be found',
        );
      }

      await this.repository.lockNotificationRowForUpdate(existing.id, tx);
      const locked = await this.repository.findNotificationById(existing.id, tx);
      if (!locked) {
        throw new NotificationException(
          HttpStatus.NOT_FOUND,
          NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
          'The requested notification could not be found',
        );
      }

      if (
        locked.deliveryStatus !== NotificationDeliveryStatus.FAILED ||
        locked.retryCount >= locked.maxRetries
      ) {
        throw new NotificationException(
          HttpStatus.CONFLICT,
          NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_ELIGIBLE_FOR_RETRY,
          'Notification is not eligible for retry',
        );
      }

      const now = new Date();
      const saved = await tx.notification.update({
        where: { id: locked.id },
        data: {
          deliveryStatus: NotificationDeliveryStatus.QUEUED,
          retryCount: locked.retryCount + 1,
          lastRetryRequestedAt: now,
          lastRetryByUserId: actor.userId,
          safeErrorCode: null,
          safeErrorMessage: null,
        },
      });

      await this.repository.recordAuditEvent(
        {
          notificationId: saved.id,
          customerId: saved.customerId,
          eventType: NotificationAuditEventType.NOTIFICATION_RETRY_REQUESTED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          reason,
          correlationId: correlationId ?? null,
          metadata: {
            retryCount: saved.retryCount,
            previousStatus: locked.deliveryStatus,
          },
        },
        tx,
      );

      return saved;
    });

    const retryQueued = await this.queueService.enqueueRetryNotification({
      notificationId: updated.id,
      requestedByUserId: actor.userId,
      correlationId,
    });

    this.logger.logStructured('info', {
      context: 'NotificationService',
      requestId: correlationId ?? 'unknown',
      action: 'admin_notification_retry_requested',
      notificationId: updated.id,
      retryCount: updated.retryCount,
      retryQueued,
    });

    return {
      notificationId: updated.id,
      deliveryStatus: updated.deliveryStatus,
      retryCount: updated.retryCount,
      retryQueued,
    };
  }

  async enqueueDomainNotification(params: {
    idempotencyKey: string;
    customerId?: string | null;
    userId?: string | null;
    orderId?: string | null;
    category: NotificationCategory;
    preferredChannel?: NotificationChannel;
    templates: Partial<Record<NotificationLocale, LocalizedMessage>> & { en: LocalizedMessage };
    variables?: Record<string, string | number | boolean | null | undefined>;
    isSensitive?: boolean;
    sourceModule: string;
    eventName: string;
    correlationId?: string;
    metadata?: Record<string, unknown>;
  }): Promise<{ created: boolean; suppressed: boolean; notificationId?: string }> {
    try {
      const existing = await this.prisma.notification.findFirst({
        where: { idempotencyKey: params.idempotencyKey },
        select: { id: true },
      });
      if (existing) {
        return { created: false, suppressed: false, notificationId: existing.id };
      }

      const customer = params.customerId
        ? await this.prisma.customerProfile.findUnique({
            where: { id: params.customerId },
            include: { user: true, notificationPreference: true },
          })
        : null;

      const user =
        customer?.user ??
        (params.userId
          ? await this.prisma.user.findUnique({ where: { id: params.userId } })
          : null);

      const pref = customer?.notificationPreference ?? null;
      const isSecurity = params.category === NotificationCategory.TRANSACTIONAL_SECURITY;
      const isMarketing = params.category === NotificationCategory.MARKETING;
      const channel = params.preferredChannel ?? NotificationChannel.IN_APP;

      // Enforce consent/opt-out strictly; security alerts are always permitted.
      let suppressed = false;
      if (!isSecurity) {
        if (isMarketing) {
          const allowedMarketing =
            Boolean(pref?.marketingConsentGranted) &&
            (channel === NotificationChannel.SMS
              ? Boolean(pref?.marketingSmsEnabled)
              : channel === NotificationChannel.EMAIL
                ? Boolean(pref?.marketingEmailEnabled)
                : channel === NotificationChannel.WHATSAPP
                  ? Boolean(pref?.marketingWhatsappEnabled)
                  : false);
          if (!allowedMarketing) {
            suppressed = true;
          }
        } else if (pref) {
          if (channel === NotificationChannel.SMS && !pref.transactionalSmsEnabled) {
            suppressed = true;
          } else if (channel === NotificationChannel.EMAIL && !pref.transactionalEmailEnabled) {
            suppressed = true;
          } else if (
            channel === NotificationChannel.WHATSAPP &&
            !pref.transactionalWhatsappEnabled
          ) {
            suppressed = true;
          } else if (channel === NotificationChannel.IN_APP && !pref.transactionalInAppEnabled) {
            suppressed = true;
          }
        }
      }

      const localized = resolveLocalizedTemplate(
        params.templates,
        customer?.preferredLanguage ?? 'ENGLISH',
        params.variables ?? {},
      );

      const recipientMasked =
        channel === NotificationChannel.EMAIL
          ? maskEmail(user?.email ?? 'unknown@example.com')
          : maskMobile(user?.mobileNumber ?? '0000');

      const created = await this.prisma.notification.create({
        data: {
          customerId: customer?.id ?? null,
          userId: user?.id ?? params.userId ?? null,
          orderId: params.orderId ?? null,
          channel,
          category: params.category,
          recipientMasked,
          title: localized.title.slice(0, 200),
          customerSafeMessage: (params.isSensitive
            ? 'Security notification content is hidden for your protection.'
            : localized.body
          ).slice(0, 1000),
          containsSensitiveData: Boolean(params.isSensitive || isSecurity),
          deliveryStatus: suppressed
            ? NotificationDeliveryStatus.SUPPRESSED
            : NotificationDeliveryStatus.QUEUED,
          idempotencyKey: params.idempotencyKey,
          providerName:
            channel === NotificationChannel.IN_APP
              ? 'IN_APP_INTERNAL'
              : (this.providerRegistry?.getChannelProvider(channel).providerName ?? 'UNCONFIGURED'),
          providerMetadataRedacted: {
            sourceModule: params.sourceModule,
            eventName: params.eventName,
            locale: localized.locale,
            ...(params.metadata ?? {}),
          },
        },
      });

      if (!suppressed) {
        await this.queueService.enqueueDispatchNotification({
          notificationId: created.id,
          correlationId: params.correlationId,
        });
      }

      return { created: true, suppressed, notificationId: created.id };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { created: false, suppressed: false };
      }
      this.logger.logStructured('warn', {
        context: 'NotificationService',
        action: 'enqueue_domain_notification_failed',
        sourceModule: params.sourceModule,
        eventName: params.eventName,
        errorName: error instanceof Error ? error.name : 'UnknownError',
      });
      return { created: false, suppressed: false };
    }
  }

  async processNotificationDeliveryJob(
    notificationId: string,
    correlationId?: string,
  ): Promise<{ processed: boolean; status: NotificationDeliveryStatus }> {
    // Phase 1: Atomically claim row and mark PROCESSING before external I/O.
    const claimed = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findNotificationById(notificationId, tx);
      if (!existing) {
        return null;
      }

      await this.repository.lockNotificationRowForUpdate(existing.id, tx);
      const locked = await this.repository.findNotificationById(existing.id, tx);
      if (!locked) {
        return null;
      }

      // Idempotency: do not re-send notifications already accepted, sent, delivered, or suppressed.
      if (
        locked.deliveryStatus === NotificationDeliveryStatus.DELIVERED ||
        locked.deliveryStatus === NotificationDeliveryStatus.SENT ||
        locked.deliveryStatus === NotificationDeliveryStatus.ACCEPTED_BY_PROVIDER ||
        locked.deliveryStatus === NotificationDeliveryStatus.SUPPRESSED
      ) {
        return { alreadyHandled: true as const, notification: locked };
      }

      const processing = await tx.notification.update({
        where: { id: locked.id },
        data: { deliveryStatus: NotificationDeliveryStatus.PROCESSING },
      });

      const attemptCount = await tx.notificationDeliveryAttempt.count({
        where: { notificationId: locked.id },
      });

      return {
        alreadyHandled: false as const,
        notification: processing,
        attemptNumber: attemptCount + 1,
      };
    });

    if (!claimed) {
      return { processed: false, status: NotificationDeliveryStatus.FAILED };
    }

    if (claimed.alreadyHandled) {
      return { processed: false, status: claimed.notification.deliveryStatus };
    }

    const { notification, attemptNumber } = claimed;
    const now = new Date();

    // IN_APP notifications are genuinely delivered once persisted inside the platform DB.
    if (notification.channel === NotificationChannel.IN_APP) {
      const providerRef = `inapp_${notification.id.slice(0, 8)}_${attemptNumber}`;
      await this.repository.runInTransaction(async (tx) => {
        await tx.notification.update({
          where: { id: notification.id },
          data: {
            deliveryStatus: NotificationDeliveryStatus.DELIVERED,
            providerName: 'IN_APP_INTERNAL',
            providerMessageRef: providerRef,
            isMockDelivery: false,
            sentAt: notification.sentAt ?? now,
            deliveredAt: now,
          },
        });
        await tx.notificationDeliveryAttempt.create({
          data: {
            notificationId: notification.id,
            attemptNumber,
            channel: notification.channel,
            providerName: 'IN_APP_INTERNAL',
            status: NotificationDeliveryStatus.DELIVERED,
            providerReference: providerRef,
          },
        });
        await this.repository.recordAuditEvent(
          {
            notificationId: notification.id,
            customerId: notification.customerId,
            eventType: NotificationAuditEventType.NOTIFICATION_DELIVERED,
            actorType: OrderStatusActorType.SYSTEM,
            correlationId: correlationId ?? null,
            metadata: { attemptNumber, channel: 'IN_APP' },
          },
          tx,
        );
      });
      return { processed: true, status: NotificationDeliveryStatus.DELIVERED };
    }

    // External channel dispatch (EMAIL / SMS / WHATSAPP) via configured provider adapter.
    if (!this.providerRegistry) {
      await this.recordFailedDeliveryAttempt({
        notification,
        attemptNumber,
        providerName: 'UNCONFIGURED',
        safeErrorCode: 'NOTIFICATION_PROVIDER_NOT_CONFIGURED',
        safeErrorMessage: `${notification.channel} provider registry is unavailable`,
        correlationId,
      });
      return { processed: true, status: NotificationDeliveryStatus.FAILED };
    }

    const sendResult = await this.providerRegistry.dispatch({
      notificationId: notification.id,
      channel: notification.channel,
      recipient: notification.recipientMasked,
      subject: notification.title,
      body: notification.customerSafeMessage,
      isSensitive: notification.containsSensitiveData,
      correlationId,
      idempotencyKey: notification.idempotencyKey ?? undefined,
    });

    if (!sendResult.ok) {
      await this.recordFailedDeliveryAttempt({
        notification,
        attemptNumber,
        providerName: sendResult.providerName,
        safeErrorCode: sendResult.safeErrorCode ?? 'NOTIFICATION_PROVIDER_ERROR',
        safeErrorMessage: sendResult.safeErrorMessage ?? 'Provider dispatch failed',
        correlationId,
      });

      if (sendResult.retryable && attemptNumber < notification.maxRetries) {
        // Throw so BullMQ retries with exponential backoff + jitter.
        throw new Error(sendResult.safeErrorCode ?? 'NOTIFICATION_PROVIDER_ERROR');
      }

      return { processed: true, status: NotificationDeliveryStatus.FAILED };
    }

    // Never mark external Email/SMS/WhatsApp as DELIVERED just because the worker finished.
    const nextStatus =
      sendResult.status === 'SENT'
        ? NotificationDeliveryStatus.SENT
        : NotificationDeliveryStatus.ACCEPTED_BY_PROVIDER;

    await this.repository.runInTransaction(async (tx) => {
      await tx.notification.update({
        where: { id: notification.id },
        data: {
          deliveryStatus: nextStatus,
          providerName: sendResult.providerName,
          providerMessageRef: sendResult.providerMessageRef ?? notification.providerMessageRef,
          isMockDelivery: sendResult.isMock,
          providerMetadataRedacted: (sendResult.metadataRedacted ??
            notification.providerMetadataRedacted ??
            undefined) as Prisma.InputJsonValue | undefined,
          sentAt: nextStatus === NotificationDeliveryStatus.SENT ? now : notification.sentAt,
          safeErrorCode: null,
          safeErrorMessage: null,
        },
      });
      await tx.notificationDeliveryAttempt.create({
        data: {
          notificationId: notification.id,
          attemptNumber,
          channel: notification.channel,
          providerName: sendResult.providerName,
          status: nextStatus,
          providerReference: sendResult.providerMessageRef ?? null,
        },
      });
      await this.repository.recordAuditEvent(
        {
          notificationId: notification.id,
          customerId: notification.customerId,
          eventType:
            nextStatus === NotificationDeliveryStatus.SENT
              ? NotificationAuditEventType.NOTIFICATION_SENT
              : NotificationAuditEventType.NOTIFICATION_ACCEPTED_BY_PROVIDER,
          actorType: OrderStatusActorType.SYSTEM,
          correlationId: correlationId ?? null,
          metadata: {
            attemptNumber,
            providerName: sendResult.providerName,
            isMock: sendResult.isMock,
          },
        },
        tx,
      );
    });

    return { processed: true, status: nextStatus };
  }

  async processDeliveryCallback(params: {
    providerName: string;
    providerMessageRef: string;
    status: 'SENT' | 'DELIVERED' | 'FAILED';
    safeErrorCode?: string;
    safeErrorMessage?: string;
    providerEventId?: string;
    correlationId?: string;
  }): Promise<{ updated: boolean; status: NotificationDeliveryStatus | null }> {
    return this.repository.runInTransaction(async (tx) => {
      const existing = await tx.notification.findFirst({
        where: { providerMessageRef: params.providerMessageRef },
      });
      if (!existing) {
        return { updated: false, status: null };
      }

      await this.repository.lockNotificationRowForUpdate(existing.id, tx);
      const locked = await tx.notification.findUnique({ where: { id: existing.id } });
      if (!locked) {
        return { updated: false, status: null };
      }

      // Never downgrade a terminal DELIVERED status or replay identical status.
      if (locked.deliveryStatus === NotificationDeliveryStatus.DELIVERED) {
        return { updated: false, status: locked.deliveryStatus };
      }

      const nextStatus =
        params.status === 'DELIVERED'
          ? NotificationDeliveryStatus.DELIVERED
          : params.status === 'SENT'
            ? NotificationDeliveryStatus.SENT
            : NotificationDeliveryStatus.FAILED;

      if (locked.deliveryStatus === nextStatus) {
        return { updated: false, status: locked.deliveryStatus };
      }

      const now = new Date();
      await tx.notification.update({
        where: { id: locked.id },
        data: {
          deliveryStatus: nextStatus,
          deliveryReceiptStatus: params.status,
          lastCallbackAt: now,
          ...(nextStatus === NotificationDeliveryStatus.SENT
            ? { sentAt: locked.sentAt ?? now }
            : {}),
          ...(nextStatus === NotificationDeliveryStatus.DELIVERED
            ? { sentAt: locked.sentAt ?? now, deliveredAt: now }
            : {}),
          ...(nextStatus === NotificationDeliveryStatus.FAILED
            ? {
                failedAt: now,
                safeErrorCode: params.safeErrorCode ?? 'PROVIDER_DELIVERY_FAILED',
                safeErrorMessage:
                  params.safeErrorMessage ?? 'Provider reported notification delivery failure',
              }
            : {}),
        },
      });

      const eventType =
        nextStatus === NotificationDeliveryStatus.DELIVERED
          ? NotificationAuditEventType.NOTIFICATION_DELIVERED
          : nextStatus === NotificationDeliveryStatus.SENT
            ? NotificationAuditEventType.NOTIFICATION_SENT
            : NotificationAuditEventType.NOTIFICATION_FAILED;

      await this.repository.recordAuditEvent(
        {
          notificationId: locked.id,
          customerId: locked.customerId,
          eventType,
          actorType: OrderStatusActorType.SYSTEM,
          correlationId: params.correlationId ?? null,
          metadata: {
            providerName: params.providerName,
            providerEventId: params.providerEventId ?? null,
            receiptStatus: params.status,
          },
        },
        tx,
      );

      return { updated: true, status: nextStatus };
    });
  }

  private async recordFailedDeliveryAttempt(params: {
    notification: Notification;
    attemptNumber: number;
    providerName: string;
    safeErrorCode: string;
    safeErrorMessage: string;
    correlationId?: string;
  }): Promise<void> {
    const now = new Date();
    await this.repository.runInTransaction(async (tx) => {
      await tx.notification.update({
        where: { id: params.notification.id },
        data: {
          deliveryStatus: NotificationDeliveryStatus.FAILED,
          providerName: params.providerName,
          failedAt: now,
          safeErrorCode: params.safeErrorCode.slice(0, 80),
          safeErrorMessage: params.safeErrorMessage.slice(0, 300),
        },
      });
      await tx.notificationDeliveryAttempt.create({
        data: {
          notificationId: params.notification.id,
          attemptNumber: params.attemptNumber,
          channel: params.notification.channel,
          providerName: params.providerName,
          status: NotificationDeliveryStatus.FAILED,
          safeErrorCode: params.safeErrorCode.slice(0, 80),
          safeErrorMessage: params.safeErrorMessage.slice(0, 300),
        },
      });
      await this.repository.recordAuditEvent(
        {
          notificationId: params.notification.id,
          customerId: params.notification.customerId,
          eventType: NotificationAuditEventType.NOTIFICATION_FAILED,
          actorType: OrderStatusActorType.SYSTEM,
          correlationId: params.correlationId ?? null,
          metadata: {
            attemptNumber: params.attemptNumber,
            providerName: params.providerName,
            safeErrorCode: params.safeErrorCode,
          },
        },
        tx,
      );
    });
  }

  async listTemplates(actor: AuthenticatedActor): Promise<NotificationTemplateResponseDto[]> {
    this.accessPolicy.assertCanReadTemplates(actor);
    const rows = await this.prisma.notificationTemplate.findMany({
      orderBy: { code: 'asc' },
    });
    return rows.map((row) => this.toTemplateDto(row));
  }

  async createTemplate(
    actor: AuthenticatedActor,
    dto: CreateNotificationTemplateDto,
    correlationId?: string,
  ): Promise<NotificationTemplateResponseDto> {
    this.accessPolicy.assertCanManageTemplates(actor);

    const existing = await this.prisma.notificationTemplate.findUnique({
      where: { code: dto.code },
    });
    if (existing) {
      throw new NotificationException(
        HttpStatus.CONFLICT,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_TEMPLATE_CONFLICT,
        `Notification template code ${dto.code} already exists`,
      );
    }

    const created = await this.repository.runInTransaction(async (tx) => {
      const tpl = await tx.notificationTemplate.create({
        data: {
          code: dto.code,
          name: dto.name,
          channel: dto.channel,
          category: dto.category,
          titleTemplate: dto.titleTemplate,
          bodyTemplate: dto.bodyTemplate,
          isSensitive: dto.isSensitive ?? false,
          createdByUserId: actor.userId,
          updatedByUserId: actor.userId,
        },
      });

      await this.repository.recordAuditEvent(
        {
          templateId: tpl.id,
          eventType: NotificationAuditEventType.TEMPLATE_CREATED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          correlationId: correlationId ?? null,
        },
        tx,
      );
      return tpl;
    });

    return this.toTemplateDto(created);
  }

  async updateTemplate(
    actor: AuthenticatedActor,
    templateId: string,
    dto: UpdateNotificationTemplateDto,
    correlationId?: string,
  ): Promise<NotificationTemplateResponseDto> {
    this.accessPolicy.assertCanManageTemplates(actor);

    const updated = await this.repository.runInTransaction(async (tx) => {
      const existing = await tx.notificationTemplate.findUnique({ where: { id: templateId } });
      if (!existing) {
        throw new NotificationException(
          HttpStatus.NOT_FOUND,
          NOTIFICATION_ERROR_CODES.NOTIFICATION_TEMPLATE_NOT_FOUND,
          'Notification template was not found',
        );
      }

      const tpl = await tx.notificationTemplate.update({
        where: { id: templateId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.titleTemplate !== undefined ? { titleTemplate: dto.titleTemplate } : {}),
          ...(dto.bodyTemplate !== undefined ? { bodyTemplate: dto.bodyTemplate } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
          ...(dto.isSensitive !== undefined ? { isSensitive: dto.isSensitive } : {}),
          updatedByUserId: actor.userId,
        },
      });

      await this.repository.recordAuditEvent(
        {
          templateId: tpl.id,
          eventType: NotificationAuditEventType.TEMPLATE_UPDATED,
          actorType: OrderStatusActorType.STAFF,
          actorUserId: actor.userId,
          correlationId: correlationId ?? null,
        },
        tx,
      );
      return tpl;
    });

    return this.toTemplateDto(updated);
  }

  private redactContentForCustomer(notification: Notification): string {
    if (
      notification.containsSensitiveData ||
      notification.category === NotificationCategory.TRANSACTIONAL_SECURITY ||
      SENSITIVE_TEXT_PATTERN.test(notification.customerSafeMessage)
    ) {
      return 'Security notification content is hidden for your protection.';
    }
    return notification.customerSafeMessage;
  }

  private redactContentForAdmin(notification: Notification): string {
    if (
      notification.containsSensitiveData ||
      notification.category === NotificationCategory.TRANSACTIONAL_SECURITY ||
      SENSITIVE_TEXT_PATTERN.test(notification.customerSafeMessage)
    ) {
      return '[REDACTED SENSITIVE CONTENT]';
    }
    return notification.customerSafeMessage;
  }

  private sanitizeProviderMetadata(raw: Prisma.JsonValue | null): Record<string, unknown> | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }

    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = value;
      }
    }
    return sanitized;
  }

  private toPreferencesDto(
    pref: NotificationPreference,
  ): CustomerNotificationPreferencesResponseDto {
    return {
      customerId: pref.customerId,
      securityAlertsMandatory: true,
      transactionalInAppEnabled: pref.transactionalInAppEnabled,
      transactionalSmsEnabled: pref.transactionalSmsEnabled,
      transactionalEmailEnabled: pref.transactionalEmailEnabled,
      transactionalWhatsappEnabled: pref.transactionalWhatsappEnabled,
      marketingConsentGranted: pref.marketingConsentGranted,
      marketingSmsEnabled: pref.marketingSmsEnabled,
      marketingEmailEnabled: pref.marketingEmailEnabled,
      marketingWhatsappEnabled: pref.marketingWhatsappEnabled,
      lastConsentSource: pref.lastConsentSource,
      lastConsentUpdatedAt: pref.lastConsentUpdatedAt?.toISOString() ?? null,
      updatedAt: pref.updatedAt.toISOString(),
    };
  }

  private toCustomerItemDto(notification: Notification): CustomerNotificationItemResponseDto {
    return {
      notificationId: notification.id,
      orderId: notification.orderId,
      channel: notification.channel,
      category: notification.category,
      title: notification.title,
      message: this.redactContentForCustomer(notification),
      deliveryStatus: notification.deliveryStatus,
      isRead: notification.isRead,
      readAt: notification.readAt?.toISOString() ?? null,
      createdAt: notification.createdAt.toISOString(),
    };
  }

  private toAdminSummaryDto(notification: Notification): AdminNotificationSummaryResponseDto {
    return {
      notificationId: notification.id,
      customerId: notification.customerId,
      orderId: notification.orderId,
      channel: notification.channel,
      category: notification.category,
      recipientMasked: notification.recipientMasked,
      title: notification.title,
      safeContentSummary: this.redactContentForAdmin(notification),
      deliveryStatus: notification.deliveryStatus,
      retryCount: notification.retryCount,
      maxRetries: notification.maxRetries,
      safeErrorCode: notification.safeErrorCode,
      safeErrorMessage: notification.safeErrorMessage,
      providerName: notification.providerName,
      providerMessageRef: notification.providerMessageRef,
      providerMetadataRedacted: this.sanitizeProviderMetadata(
        notification.providerMetadataRedacted,
      ),
      isRead: notification.isRead,
      createdAt: notification.createdAt.toISOString(),
      lastRetryRequestedAt: notification.lastRetryRequestedAt?.toISOString() ?? null,
    };
  }

  private toAdminDetailDto(
    notification: NotificationWithAttempts,
  ): AdminNotificationDetailResponseDto {
    return {
      ...this.toAdminSummaryDto(notification),
      deliveryAttempts: notification.deliveryAttempts.map((a) => ({
        attemptNumber: a.attemptNumber,
        status: a.status,
        providerName: a.providerName,
        providerReference: a.providerReference,
        safeErrorCode: a.safeErrorCode,
        safeErrorMessage: a.safeErrorMessage,
        attemptedAt: a.attemptedAt.toISOString(),
      })),
    };
  }

  private toTemplateDto(tpl: NotificationTemplate): NotificationTemplateResponseDto {
    return {
      templateId: tpl.id,
      code: tpl.code,
      name: tpl.name,
      channel: tpl.channel,
      category: tpl.category,
      titleTemplate: tpl.titleTemplate,
      bodyTemplate: tpl.bodyTemplate,
      isActive: tpl.isActive,
      isSensitive: tpl.isSensitive,
      createdAt: tpl.createdAt.toISOString(),
      updatedAt: tpl.updatedAt.toISOString(),
    };
  }
}
