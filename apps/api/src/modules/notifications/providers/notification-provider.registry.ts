import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AppConfig } from '../../../config/app.config';
import type { EnvNotificationProvider } from '../../../config/env.schema';
import {
  DevMockNotificationProvider,
  DevMockSmsOtpProvider,
} from './dev-mock.providers';
import type {
  DeliveryChannelType,
  NotificationChannelProvider,
  NotificationDispatchPayload,
  NotificationProviderResult,
  SmsOtpDispatchPayload,
  SmsOtpProvider,
} from './notification-provider.types';
import {
  UnconfiguredNotificationProvider,
  UnconfiguredSmsOtpProvider,
} from './unconfigured.providers';

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, channel: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new TimeoutError(`${channel} provider timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

@Injectable()
export class NotificationProviderRegistry implements OnModuleInit {
  private readonly customProviders = new Map<DeliveryChannelType, NotificationChannelProvider>();
  private customSmsOtpProvider: SmsOtpProvider | null = null;

  constructor(private readonly configService: ConfigService) {}

  onModuleInit(): void {
    this.assertProductionConfigSafe();
  }

  private getAppConfig(): AppConfig | undefined {
    return this.configService.get<AppConfig>('app');
  }

  private getEnvironment(): string {
    return this.getAppConfig()?.environment ?? process.env.NODE_ENV ?? 'development';
  }

  private getTimeoutMs(): number {
    return this.getAppConfig()?.notifications?.providerTimeoutMs ?? 5000;
  }

  private resolveProviderKey(channel: DeliveryChannelType): EnvNotificationProvider {
    const cfg = this.getAppConfig();
    const env = this.getEnvironment();
    const fallback: EnvNotificationProvider =
      env === 'development' || env === 'test' ? 'MOCK' : 'UNCONFIGURED';
    if (channel === 'EMAIL') {
      return cfg?.notifications?.emailProvider ?? fallback;
    }
    if (channel === 'SMS') {
      return cfg?.notifications?.smsProvider ?? fallback;
    }
    return cfg?.notifications?.whatsappProvider ?? fallback;
  }

  assertProductionConfigSafe(): void {
    const env = this.getEnvironment();
    if (env !== 'production') {
      return;
    }
    for (const channel of ['EMAIL', 'SMS', 'WHATSAPP'] as const) {
      if (this.resolveProviderKey(channel) === 'MOCK') {
        throw new Error(
          `Invalid notification configuration: MOCK ${channel} provider cannot be used in production.`,
        );
      }
    }
  }

  /** Test/extension hook for registering a channel adapter without mutating global config. */
  registerChannelProvider(provider: NotificationChannelProvider): void {
    this.customProviders.set(provider.channel, provider);
  }

  /** Test/extension hook for registering an SMS OTP adapter. */
  registerSmsOtpProvider(provider: SmsOtpProvider): void {
    this.customSmsOtpProvider = provider;
  }

  getChannelProvider(channel: DeliveryChannelType): NotificationChannelProvider {
    const custom = this.customProviders.get(channel);
    if (custom) {
      return custom;
    }
    const env = this.getEnvironment();
    const key = this.resolveProviderKey(channel);
    if (key === 'MOCK' && env !== 'production') {
      return new DevMockNotificationProvider(channel, env);
    }
    return new UnconfiguredNotificationProvider(channel);
  }

  getSmsOtpProvider(): SmsOtpProvider {
    if (this.customSmsOtpProvider) {
      return this.customSmsOtpProvider;
    }
    const env = this.getEnvironment();
    const key = this.resolveProviderKey('SMS');
    if (key === 'MOCK' && env !== 'production') {
      return new DevMockSmsOtpProvider(env);
    }
    return new UnconfiguredSmsOtpProvider();
  }

  async dispatch(payload: NotificationDispatchPayload): Promise<NotificationProviderResult> {
    const provider = this.getChannelProvider(payload.channel);
    const timeoutMs = this.getTimeoutMs();
    try {
      return await withTimeout(provider.send(payload), timeoutMs, payload.channel);
    } catch (error) {
      if (error instanceof TimeoutError) {
        return {
          ok: false,
          status: 'FAILED',
          providerName: provider.providerName,
          isMock: provider.isMock,
          safeErrorCode: 'NOTIFICATION_PROVIDER_TIMEOUT',
          safeErrorMessage: error.message,
          retryable: true,
        };
      }
      return {
        ok: false,
        status: 'FAILED',
        providerName: provider.providerName,
        isMock: provider.isMock,
        safeErrorCode: 'NOTIFICATION_PROVIDER_ERROR',
        safeErrorMessage: 'Provider dispatch failed unexpectedly',
        retryable: true,
      };
    }
  }

  async dispatchOtp(payload: SmsOtpDispatchPayload): Promise<NotificationProviderResult> {
    const provider = this.getSmsOtpProvider();
    const timeoutMs = this.getTimeoutMs();
    try {
      return await withTimeout(provider.sendOtp(payload), timeoutMs, 'SMS');
    } catch (error) {
      if (error instanceof TimeoutError) {
        return {
          ok: false,
          status: 'FAILED',
          providerName: provider.providerName,
          isMock: provider.isMock,
          safeErrorCode: 'NOTIFICATION_PROVIDER_TIMEOUT',
          safeErrorMessage: error.message,
          retryable: true,
        };
      }
      return {
        ok: false,
        status: 'FAILED',
        providerName: provider.providerName,
        isMock: provider.isMock,
        safeErrorCode: 'NOTIFICATION_PROVIDER_ERROR',
        safeErrorMessage: 'SMS OTP delivery failed unexpectedly',
        retryable: true,
      };
    }
  }
}
