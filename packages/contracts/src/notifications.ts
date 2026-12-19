export const NOTIFICATION_QUEUE_NAME = 'notification-events';
export const NOTIFICATION_RETRY_JOB = 'retry-notification';
export const NOTIFICATION_DISPATCH_JOB = 'dispatch-notification';

export const NOTIFICATION_MAX_RETRIES = 5;
export const NOTIFICATION_RETRY_BACKOFF_DELAY_MS = 2000;

export interface DispatchNotificationJobData {
  notificationId: string;
  correlationId?: string;
}

export interface RetryNotificationJobData {
  notificationId: string;
  requestedByUserId: string;
  correlationId?: string;
}
