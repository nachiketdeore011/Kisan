import { HttpStatus, Injectable } from '@nestjs/common';
import type { AuthenticatedActor } from '../../common/auth/actor-context';
import { AccountStatus, NotificationCategory, RoleCode } from '../../generated/prisma/client';
import { NOTIFICATION_ERROR_CODES, NotificationException } from './notification-errors';

export const NOTIFICATION_READ_PERMISSION = 'notifications.read';
export const NOTIFICATION_RETRY_PERMISSION = 'notifications.retry';
export const NOTIFICATION_TEMPLATES_READ_PERMISSION = 'notifications.templates.read';
export const NOTIFICATION_TEMPLATES_MANAGE_PERMISSION = 'notifications.templates.manage';

const ALLOWED_SELF_SERVICE_CONSENT_SOURCES = new Set([
  'CUSTOMER_PREFERENCE_CENTER',
  'CUSTOMER_APP',
  'CUSTOMER_WEB',
]);

@Injectable()
export class NotificationAccessPolicy {
  assertCanRetrieveOwnPreferences(
    actor: AuthenticatedActor,
    requestedCustomerId?: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' }> {
    if (actor.kind !== 'CUSTOMER') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'This endpoint is available only to authenticated customers',
      );
    }

    if (requestedCustomerId && requestedCustomerId !== actor.customerId) {
      throw new NotificationException(
        HttpStatus.NOT_FOUND,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PREFERENCES_NOT_FOUND,
        'Notification preferences could not be found',
      );
    }
  }

  assertCanUpdateOwnPreferences(
    actor: AuthenticatedActor,
    requestedCustomerId?: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' }> {
    if (actor.kind === 'STAFF') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Staff accounts cannot modify customer notification preferences through this endpoint',
      );
    }

    if (actor.kind === 'GUEST') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot modify customer notification preferences through this endpoint',
      );
    }

    if (requestedCustomerId && requestedCustomerId !== actor.customerId) {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You can modify only your own notification preferences',
      );
    }
  }

  assertMarketingConsentChangeAuthorized(params: {
    hasMarketingConsentChange: boolean;
    accountStatus: AccountStatus;
    marketingConsentLocked: boolean;
    consentSource?: string;
  }): void {
    if (!params.hasMarketingConsentChange) {
      return;
    }

    if (params.accountStatus !== AccountStatus.ACTIVE || params.marketingConsentLocked) {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_CONSENT_UPDATE_DENIED,
        'The requested consent change cannot be applied to this account',
      );
    }

    if (
      params.consentSource &&
      !ALLOWED_SELF_SERVICE_CONSENT_SOURCES.has(params.consentSource.trim().toUpperCase())
    ) {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_CONSENT_UPDATE_DENIED,
        'The requested consent change cannot be applied to this account',
      );
    }
  }

  assertCanListOwnNotifications(
    actor: AuthenticatedActor,
    requestedRecipientCustomerId?: string,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' }> {
    if (actor.kind === 'STAFF') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Staff accounts cannot access customer notification history through this endpoint',
      );
    }

    if (actor.kind === 'GUEST') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot access customer notification history through this endpoint',
      );
    }

    if (requestedRecipientCustomerId && requestedRecipientCustomerId !== actor.customerId) {
      throw new NotificationException(
        HttpStatus.NOT_FOUND,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
        'The requested notifications could not be found',
      );
    }
  }

  assertCanRetrieveOwnNotificationDetails(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' }> {
    if (actor.kind !== 'CUSTOMER') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        "This endpoint is available only to the notification's owning customer",
      );
    }
  }

  assertCanMarkOwnNotificationRead(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'CUSTOMER' }> {
    if (actor.kind === 'STAFF') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Staff accounts cannot modify customer notification read status through this endpoint',
      );
    }

    if (actor.kind === 'GUEST') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot modify customer notification read status through this endpoint',
      );
    }
  }

  assertCustomerOwnsNotification(
    actor: Extract<AuthenticatedActor, { kind: 'CUSTOMER' }>,
    notification: { customerId: string | null } | null,
  ): asserts notification is NonNullable<typeof notification> {
    if (!notification || notification.customerId !== actor.customerId) {
      throw new NotificationException(
        HttpStatus.NOT_FOUND,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_NOT_FOUND,
        'The requested notification could not be found',
      );
    }
  }

  assertCanInspectAdminNotification(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind === 'CUSTOMER') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Customers cannot access administrative notification records',
      );
    }

    if (actor.kind === 'GUEST') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot access administrative notification records',
      );
    }

    if (!actor.permissions.includes(NOTIFICATION_READ_PERMISSION)) {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You do not have permission to inspect notification records',
      );
    }
  }

  assertCanListAdminNotifications(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind === 'CUSTOMER') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Customers cannot access the administrative notification list',
      );
    }

    if (actor.kind === 'GUEST') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot access the administrative notification list',
      );
    }

    if (!actor.permissions.includes(NOTIFICATION_READ_PERMISSION)) {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You do not have permission to list administrative notifications',
      );
    }
  }

  assertCanRetryAdminNotification(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind === 'CUSTOMER') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Customers cannot retry administrative notifications',
      );
    }

    if (actor.kind === 'GUEST') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Guest accounts cannot retry notifications',
      );
    }

    if (!actor.permissions.includes(NOTIFICATION_RETRY_PERMISSION)) {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You do not have permission to retry failed notifications',
      );
    }
  }

  assertCanReadTemplates(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind === 'CUSTOMER' || actor.kind === 'GUEST') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Only authorized staff may view notification templates',
      );
    }

    if (!actor.permissions.includes(NOTIFICATION_TEMPLATES_READ_PERMISSION)) {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You do not have permission to view notification templates',
      );
    }
  }

  assertCanManageTemplates(
    actor: AuthenticatedActor,
  ): asserts actor is Extract<AuthenticatedActor, { kind: 'STAFF' }> {
    if (actor.kind === 'CUSTOMER' || actor.kind === 'GUEST') {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Only authorized staff may manage notification templates',
      );
    }

    if (!actor.permissions.includes(NOTIFICATION_TEMPLATES_MANAGE_PERMISSION)) {
      throw new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You do not have permission to manage notification templates',
      );
    }
  }

  resolvePermittedAdminCategories(
    actor: Extract<AuthenticatedActor, { kind: 'STAFF' }>,
  ): NotificationCategory[] {
    if (
      actor.roles.includes(RoleCode.MAIN_ADMIN) ||
      actor.roles.includes(RoleCode.OPERATIONS_MANAGER)
    ) {
      return [
        NotificationCategory.TRANSACTIONAL_ORDER,
        NotificationCategory.TRANSACTIONAL_PAYMENT,
        NotificationCategory.TRANSACTIONAL_SECURITY,
        NotificationCategory.OPERATIONAL_ALERT,
        NotificationCategory.MARKETING,
      ];
    }

    if (actor.roles.includes(RoleCode.MARKETING_STAFF)) {
      return [NotificationCategory.MARKETING];
    }

    // Customer support, read-only analysts, and other authorized staff exclude security-token records
    return [
      NotificationCategory.TRANSACTIONAL_ORDER,
      NotificationCategory.TRANSACTIONAL_PAYMENT,
      NotificationCategory.OPERATIONAL_ALERT,
      NotificationCategory.MARKETING,
    ];
  }
}
