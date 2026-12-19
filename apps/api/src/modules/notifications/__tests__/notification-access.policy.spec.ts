import { HttpStatus } from '@nestjs/common';
import type { AuthenticatedActor } from '../../../common/auth/actor-context';
import { AccountStatus, NotificationCategory, RoleCode } from '../../../generated/prisma/client';
import { NotificationAccessPolicy } from '../notification-access.policy';
import { NOTIFICATION_ERROR_CODES, NotificationException } from '../notification-errors';

describe('NotificationAccessPolicy', () => {
  const policy = new NotificationAccessPolicy();

  const customerA: AuthenticatedActor = {
    kind: 'CUSTOMER',
    userId: 'user-a',
    customerId: 'cust-a',
  };

  const guest: AuthenticatedActor = {
    kind: 'GUEST',
    orderId: 'order-1',
    guestMobileNumber: '+919900001111',
    otpVerificationRef: 'otp-1',
  };

  const staffWithoutPerms: AuthenticatedActor = {
    kind: 'STAFF',
    userId: 'staff-1',
    staffId: 'sp-1',
    roles: [RoleCode.OPERATIONS_MANAGER],
    permissions: [],
  };

  const staffWithRetryAndRead: AuthenticatedActor = {
    kind: 'STAFF',
    userId: 'staff-2',
    staffId: 'sp-2',
    roles: [RoleCode.OPERATIONS_MANAGER],
    permissions: ['notifications.read', 'notifications.retry'],
  };

  it('rejects non-customer actors from customer preferences endpoints with exact messages', () => {
    expect(() => policy.assertCanRetrieveOwnPreferences(staffWithRetryAndRead)).toThrow(
      new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'This endpoint is available only to authenticated customers',
      ),
    );

    expect(() => policy.assertCanRetrieveOwnPreferences(customerA, 'cust-b')).toThrow(
      new NotificationException(
        HttpStatus.NOT_FOUND,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PREFERENCES_NOT_FOUND,
        'Notification preferences could not be found',
      ),
    );

    expect(() => policy.assertCanUpdateOwnPreferences(staffWithRetryAndRead)).toThrow(
      new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'Staff accounts cannot modify customer notification preferences through this endpoint',
      ),
    );

    expect(() => policy.assertCanUpdateOwnPreferences(customerA, 'cust-b')).toThrow(
      new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_PERMISSION_DENIED,
        'You can modify only your own notification preferences',
      ),
    );
  });

  it('enforces marketing consent authorization and rejects locked/restricted updates', () => {
    expect(() =>
      policy.assertMarketingConsentChangeAuthorized({
        hasMarketingConsentChange: true,
        accountStatus: AccountStatus.ACTIVE,
        marketingConsentLocked: true,
      }),
    ).toThrow(
      new NotificationException(
        HttpStatus.FORBIDDEN,
        NOTIFICATION_ERROR_CODES.NOTIFICATION_CONSENT_UPDATE_DENIED,
        'The requested consent change cannot be applied to this account',
      ),
    );

    expect(() =>
      policy.assertMarketingConsentChangeAuthorized({
        hasMarketingConsentChange: true,
        accountStatus: AccountStatus.SUSPENDED,
        marketingConsentLocked: false,
      }),
    ).toThrow(NotificationException);

    expect(() =>
      policy.assertMarketingConsentChangeAuthorized({
        hasMarketingConsentChange: true,
        accountStatus: AccountStatus.ACTIVE,
        marketingConsentLocked: false,
        consentSource: 'CUSTOMER_PREFERENCE_CENTER',
      }),
    ).not.toThrow();
  });

  it('checks explicit DB permissions on admin endpoints even for operations manager role', () => {
    expect(() => policy.assertCanInspectAdminNotification(customerA)).toThrow(
      'Customers cannot access administrative notification records',
    );
    expect(() => policy.assertCanInspectAdminNotification(guest)).toThrow(
      'Guest accounts cannot access administrative notification records',
    );
    expect(() => policy.assertCanInspectAdminNotification(staffWithoutPerms)).toThrow(
      'You do not have permission to inspect notification records',
    );
    expect(() => policy.assertCanRetryAdminNotification(staffWithoutPerms)).toThrow(
      'You do not have permission to retry failed notifications',
    );
    expect(() => policy.assertCanRetryAdminNotification(staffWithRetryAndRead)).not.toThrow();
  });

  it('scopes support staff away from security-token notification category', () => {
    const supportStaff: AuthenticatedActor = {
      kind: 'STAFF',
      userId: 'staff-3',
      staffId: 'sp-3',
      roles: [RoleCode.CUSTOMER_SUPPORT],
      permissions: ['notifications.read'],
    };

    const categories = policy.resolvePermittedAdminCategories(supportStaff);
    expect(categories).not.toContain(NotificationCategory.TRANSACTIONAL_SECURITY);
    expect(categories).toContain(NotificationCategory.TRANSACTIONAL_ORDER);
  });
});
