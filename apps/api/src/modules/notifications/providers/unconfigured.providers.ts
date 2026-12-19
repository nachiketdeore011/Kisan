import type {
  DeliveryChannelType,
  NotificationChannelProvider,
  NotificationDispatchPayload,
  NotificationProviderResult,
  SmsOtpDispatchPayload,
  SmsOtpProvider,
} from './notification-provider.types';

export class UnconfiguredNotificationProvider implements NotificationChannelProvider {
  readonly providerName: string;
  readonly isMock = false;

  constructor(readonly channel: DeliveryChannelType) {
    this.providerName = `UNCONFIGURED_${channel}`;
  }

  async send(_payload: NotificationDispatchPayload): Promise<NotificationProviderResult> {
    return {
      ok: false,
      status: 'FAILED',
      providerName: this.providerName,
      isMock: false,
      safeErrorCode: 'NOTIFICATION_PROVIDER_NOT_CONFIGURED',
      safeErrorMessage: `${this.channel} provider is not configured for this environment`,
      retryable: false,
      metadataRedacted: {
        channel: this.channel,
        configured: false,
      },
    };
  }
}

export class UnconfiguredSmsOtpProvider implements SmsOtpProvider {
  readonly providerName = 'UNCONFIGURED_SMS';
  readonly isMock = false;

  async sendOtp(_payload: SmsOtpDispatchPayload): Promise<NotificationProviderResult> {
    return {
      ok: false,
      status: 'FAILED',
      providerName: this.providerName,
      isMock: false,
      safeErrorCode: 'NOTIFICATION_PROVIDER_NOT_CONFIGURED',
      safeErrorMessage: 'SMS OTP provider is not configured for this environment',
      retryable: false,
      metadataRedacted: {
        channel: 'SMS',
        configured: false,
      },
    };
  }
}
