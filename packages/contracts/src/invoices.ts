export const INVOICE_QUEUE_NAME = 'invoice-events';
export const INVOICE_ISSUE_FOR_ORDER_JOB = 'issue-invoice-for-order';
export const INVOICE_GENERATE_PDF_JOB = 'generate-invoice-pdf';
export const INVOICE_PDF_MAX_RETRIES = 5;
export const INVOICE_PDF_BACKOFF_DELAY_MS = 2000;

export interface IssueInvoiceForOrderJobData {
  orderId: string;
  correlationId?: string;
  triggerSource?: string;
}

export interface GenerateInvoicePdfJobData {
  invoiceId: string;
  correlationId?: string;
  reason?: string;
}
