import { HttpStatus } from '@nestjs/common';
import { AUTH_ERROR_CODES } from '../../common/auth/auth-errors';
import { AppException } from '../../common/exceptions/app.exception';

export const NOTIFICATION_ERROR_CODES = {
  // Authentication & Authorization
  AUTHENTICATION_REQUIRED: AUTH_ERROR_CODES.AUTHENTICATION_REQUIRED,
  AUTHENTICATION_INVALID: AUTH_ERROR_CODES.AUTHENTICATION_INVALID,
  AUTHENTICATION_EXPIRED: AUTH_ERROR_CODES.AUTHENTICATION_EXPIRED,
  NOTIFICATION_PERMISSION_DENIED: 'NOTIFICATION_PERMISSION_DENIED',
  NOTIFICATION_CONSENT_UPDATE_DENIED: 'NOTIFICATION_CONSENT_UPDATE_DENIED',

  // Request Validation
  NOTIFICATION_REQUEST_INVALID: 'NOTIFICATION_REQUEST_INVALID',

  // Resource Lookups
  NOTIFICATION_NOT_FOUND: 'NOTIFICATION_NOT_FOUND',
  NOTIFICATION_PREFERENCES_NOT_FOUND: 'NOTIFICATION_PREFERENCES_NOT_FOUND',
  NOTIFICATION_TEMPLATE_NOT_FOUND: 'NOTIFICATION_TEMPLATE_NOT_FOUND',

  // Lifecycle & Retries
  NOTIFICATION_NOT_ELIGIBLE_FOR_RETRY: 'NOTIFICATION_NOT_ELIGIBLE_FOR_RETRY',
  NOTIFICATION_TEMPLATE_CONFLICT: 'NOTIFICATION_TEMPLATE_CONFLICT',
  NOTIFICATION_RETRY_UNAVAILABLE: 'NOTIFICATION_RETRY_UNAVAILABLE',

  // Providers & Delivery Callbacks
  NOTIFICATION_PROVIDER_NOT_CONFIGURED: 'NOTIFICATION_PROVIDER_NOT_CONFIGURED',
  NOTIFICATION_WEBHOOK_SIGNATURE_INVALID: 'NOTIFICATION_WEBHOOK_SIGNATURE_INVALID',
  NOTIFICATION_WEBHOOK_TIMESTAMP_EXPIRED: 'NOTIFICATION_WEBHOOK_TIMESTAMP_EXPIRED',
} as const;

export type NotificationErrorCode =
  (typeof NOTIFICATION_ERROR_CODES)[keyof typeof NOTIFICATION_ERROR_CODES];

export interface NotificationErrorDetail {
  field: string;
  code: string;
  message: string;
}

export class NotificationException extends AppException {
  readonly details: NotificationErrorDetail[];

  constructor(
    statusCode: HttpStatus,
    code: NotificationErrorCode,
    message: string,
    details: NotificationErrorDetail[] = [],
  ) {
    super(message, statusCode, code);
    this.details = details;
  }
}
