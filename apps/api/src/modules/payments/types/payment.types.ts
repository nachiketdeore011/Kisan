import type { PaymentStatus, PaymentStatusChangeSource } from '../../../generated/prisma/client';

export interface VerifiedPaymentEvidence {
  changeSource: Extract<PaymentStatusChangeSource, 'PAYMENT_GATEWAY' | 'WEBHOOK'>;
  gatewayPaymentRef: string;
  gatewayOrderRef?: string;
  verifiedAmountPaise: number;
  referenceIdentifier?: string;
}

export interface TransitionPaymentStatusInput {
  paymentId: string;
  toStatus: PaymentStatus;
  changeSource: PaymentStatusChangeSource;
  reason: string;
  referenceIdentifier?: string;
  failureCode?: string;
  safeFailureMessage?: string;
  refundDeltaPaise?: number;
  verifiedEvidence?: VerifiedPaymentEvidence;
}
