export type DeliveryChannelType = 'EMAIL' | 'SMS' | 'WHATSAPP';

export type ProviderSendStatus = 'ACCEPTED_BY_PROVIDER' | 'SENT' | 'FAILED';

export interface NotificationDispatchPayload {
  notificationId: string;
  channel: DeliveryChannelType;
  recipient: string;
  subject?: string;
  body: string;
  templateCode?: string;
  locale?: 'en' | 'mr' | 'hi';
  isSensitive?: boolean;
  correlationId?: string;
  idempotencyKey?: string;
}

export interface SmsOtpDispatchPayload {
  challengeId: string;
  recipientMobile: string;
  otp: string;
  expiresInMinutes: number;
  purpose: string;
  correlationId?: string;
}

export interface NotificationProviderResult {
  ok: boolean;
  status: ProviderSendStatus;
  providerName: string;
  isMock: boolean;
  providerMessageRef?: string;
  safeErrorCode?: string;
  safeErrorMessage?: string;
  retryable: boolean;
  metadataRedacted?: Record<string, unknown>;
}

export interface NotificationChannelProvider {
  readonly channel: DeliveryChannelType;
  readonly providerName: string;
  readonly isMock: boolean;
  send(payload: NotificationDispatchPayload): Promise<NotificationProviderResult>;
}

export interface SmsOtpProvider {
  readonly providerName: string;
  readonly isMock: boolean;
  sendOtp(payload: SmsOtpDispatchPayload): Promise<NotificationProviderResult>;
}
