export const PAYMENT_REFUND_QUEUE_NAME = 'payment-refund-events';
export const PAYMENT_REFUND_JOB_NAME = 'process-payment-refund';
export const PAYMENT_REFUND_MAX_RETRIES = 5;
export const PAYMENT_REFUND_BACKOFF_DELAY_MS = 2000;

export interface PaymentRefundJobData {
  refundId: string;
  correlationId?: string;
  reason?: string;
}
