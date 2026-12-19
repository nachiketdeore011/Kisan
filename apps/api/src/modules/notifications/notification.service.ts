import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import {
  ConsentStatus,
  ConsentType,
  NotificationAuditEventType,
  NotificationCategory,
  NotificationDeliveryStatus,
  OrderStatusActorType,
  type Notification,
  type NotificationPreference,
  type NotificationTemplate,
  type Prisma,
} from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { StructuredLoggerService } from '../../shared/logger/structured-logger.service';
import { NotificationAccessPolicy } from './notification-access.policy';
import { NOTIFICATION_ERROR_CODES, NotificationException } from './notification-errors';
import { NotificationQueueService } from './notification.queue';
import { NotificationRepository, type NotificationWithAttempts } from './notification.repository';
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

  async processNotificationDeliveryJob(
    notificationId: string,
    correlationId?: string,
  ): Promise<{ processed: boolean; status: NotificationDeliveryStatus }> {
    const claimed = await this.repository.runInTransaction(async (tx) => {
      const existing = await this.repository.findNotificationById(notificationId, tx);
      if (!existing) {
        return null;
      }

      await this.repository.lockNotificationRowForUpdate(existing.id, tx);
      const locked = await this.repository.findNotificationById(existing.id, tx);
      if (
        !locked ||
        locked.deliveryStatus === NotificationDeliveryStatus.DELIVERED ||
        locked.deliveryStatus === NotificationDeliveryStatus.SENT
      ) {
        return null;
      }

      const now = new Date();
      const attemptCount = await tx.notificationDeliveryAttempt.count({
        where: { notificationId: locked.id },
      });
      const attemptNumber = attemptCount + 1;
      const providerRef = `mock_msg_${locked.id.slice(0, 8)}_${attemptNumber}`;

      const delivered = await tx.notification.update({
        where: { id: locked.id },
        data: {
          deliveryStatus: NotificationDeliveryStatus.DELIVERED,
          providerMessageRef: providerRef,
          sentAt: locked.sentAt ?? now,
          deliveredAt: now,
        },
      });

      await tx.notificationDeliveryAttempt.create({
        data: {
          notificationId: locked.id,
          attemptNumber,
          channel: locked.channel,
          providerName: locked.providerName,
          status: NotificationDeliveryStatus.DELIVERED,
          providerReference: providerRef,
        },
      });

      await this.repository.recordAuditEvent(
        {
          notificationId: locked.id,
          customerId: locked.customerId,
          eventType: NotificationAuditEventType.NOTIFICATION_DELIVERED,
          actorType: OrderStatusActorType.SYSTEM,
          correlationId: correlationId ?? null,
          metadata: { attemptNumber, providerReference: providerRef },
        },
        tx,
      );

      return delivered;
    });

    return {
      processed: claimed !== null,
      status: claimed?.deliveryStatus ?? NotificationDeliveryStatus.DELIVERED,
    };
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
