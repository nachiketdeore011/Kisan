export const CREDIT_NOTE_QUEUE_NAME = 'credit-note-events';
export const CREDIT_NOTE_ISSUE_JOB = 'issue-credit-note';
export const CREDIT_NOTE_GENERATE_PDF_JOB = 'generate-credit-note-pdf';
export const CREDIT_NOTE_EVALUATE_REFUND_JOB = 'evaluate-refund-credit-note';
export const CREDIT_NOTE_PDF_MAX_RETRIES = 5;
export const CREDIT_NOTE_PDF_BACKOFF_DELAY_MS = 2000;

export interface IssueCreditNoteJobData {
  creditNoteId: string;
  correlationId?: string;
  actorUserId?: string;
}

export interface GenerateCreditNotePdfJobData {
  creditNoteId: string;
  correlationId?: string;
  reason?: string;
}

export interface EvaluateRefundCreditNoteJobData {
  refundId: string;
  correlationId?: string;
}
