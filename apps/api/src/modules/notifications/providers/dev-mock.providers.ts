import { randomUUID } from 'node:crypto';
import type {
  DeliveryChannelType,
  NotificationChannelProvider,
  NotificationDispatchPayload,
  NotificationProviderResult,
  SmsOtpDispatchPayload,
  SmsOtpProvider,
} from './notification-provider.types';

function assertNotProduction(environment: string, channel: string): void {
  if (environment === 'production') {
    throw new Error(
      `MOCK ${channel} notification provider is forbidden in production environment.`,
    );
  }
}

export class DevMockNotificationProvider implements NotificationChannelProvider {
  readonly providerName: string;
  readonly isMock = true;

  constructor(
    readonly channel: DeliveryChannelType,
    private readonly environment: string,
  ) {
    this.providerName = `DEV_MOCK_${channel}`;
  }

  async send(payload: NotificationDispatchPayload): Promise<NotificationProviderResult> {
    assertNotProduction(this.environment, this.channel);
    const ref = `mock_${this.channel.toLowerCase()}_${randomUUID().slice(0, 12)}`;
    // Dev mock never marks external channel messages as DELIVERED.
    return {
      ok: true,
      status: 'ACCEPTED_BY_PROVIDER',
      providerName: this.providerName,
      isMock: true,
      providerMessageRef: ref,
      retryable: false,
      metadataRedacted: {
        isMock: true,
        channel: this.channel,
        locale: payload.locale ?? 'en',
        ...(payload.templateCode ? { templateCode: payload.templateCode } : {}),
        note: 'Accepted by development mock provider; not a real external delivery.',
      },
    };
  }
}

export class DevMockSmsOtpProvider implements SmsOtpProvider {
  readonly providerName = 'DEV_MOCK_SMS';
  readonly isMock = true;

  constructor(private readonly environment: string) {}

  async sendOtp(payload: SmsOtpDispatchPayload): Promise<NotificationProviderResult> {
    assertNotProduction(this.environment, 'SMS');
    // Never log or echo the OTP value inside provider metadata.
    const ref = `mock_otp_${randomUUID().slice(0, 12)}`;
    return {
      ok: true,
      status: 'ACCEPTED_BY_PROVIDER',
      providerName: this.providerName,
      isMock: true,
      providerMessageRef: ref,
      retryable: false,
      metadataRedacted: {
        isMock: true,
        purpose: payload.purpose,
        challengeId: payload.challengeId,
        note: 'Accepted by development mock SMS adapter; not a real SMS delivery.',
      },
    };
  }
}
