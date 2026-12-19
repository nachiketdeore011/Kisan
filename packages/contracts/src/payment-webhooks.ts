export const PAYMENT_WEBHOOK_QUEUE_NAME = 'payment-webhook-events';
export const PAYMENT_WEBHOOK_JOB_NAME = 'process-payment-webhook';
export const PAYMENT_WEBHOOK_MAX_RETRIES = 5;
export const PAYMENT_WEBHOOK_BACKOFF_DELAY_MS = 2000;

export interface PaymentWebhookJobData {
  eventId: string;
  correlationId?: string;
  reason?: string;
}
