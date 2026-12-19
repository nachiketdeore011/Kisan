import { HttpStatus, Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../../common/exceptions/app.exception';
import type { AppConfig } from '../../../config/app.config';
import { PaymentProvider } from '../../../generated/prisma/client';
import { PAYMENT_GATEWAY_PROVIDERS, type PaymentGateway } from './payment-gateway.interface';

const KNOWN_PAYMENT_PROVIDERS = Object.values(PaymentProvider);

@Injectable()
export class PaymentGatewayRegistry implements OnModuleInit {
  private readonly providers = new Map<PaymentProvider, PaymentGateway>();

  constructor(
    private readonly configService: ConfigService,
    @Inject(PAYMENT_GATEWAY_PROVIDERS) registeredProviders: PaymentGateway[],
  ) {
    const appCfg = this.configService.get<AppConfig>('app');
    const isProduction = appCfg?.environment === 'production';

    for (const gateway of registeredProviders) {
      if (isProduction && gateway.provider === PaymentProvider.MOCK) {
        throw new Error('Mock payment provider cannot be registered in production.');
      }
      if (this.providers.has(gateway.provider)) {
        throw new Error(`Duplicate payment gateway provider registration: ${gateway.provider}`);
      }
      this.providers.set(gateway.provider, gateway);
    }
  }

  onModuleInit(): void {
    const configured = this.getConfiguredProviderCode();
    const appCfg = this.configService.get<AppConfig>('app');

    if (appCfg?.environment === 'production' && configured === PaymentProvider.MOCK) {
      throw new Error('MOCK payment provider is prohibited in production.');
    }
  }

  getConfiguredProviderCode(): PaymentProvider {
    const appCfg = this.configService.get<AppConfig>('app');
    const configured = appCfg?.paymentProvider ?? PaymentProvider.MOCK;

    if (!KNOWN_PAYMENT_PROVIDERS.includes(configured)) {
      throw new AppException(
        `Unknown configured payment provider: ${String(configured)}`,
        HttpStatus.INTERNAL_SERVER_ERROR,
        'UNKNOWN_PAYMENT_PROVIDER',
      );
    }

    return configured;
  }

  getDefaultProvider(): PaymentGateway {
    return this.getProvider(this.getConfiguredProviderCode());
  }

  assertProviderPermittedAndAvailable(provider: PaymentProvider): PaymentGateway {
    return this.getProvider(provider);
  }

  getProvider(provider: PaymentProvider): PaymentGateway {
    if (!KNOWN_PAYMENT_PROVIDERS.includes(provider)) {
      throw new AppException(
        `Unknown payment provider: ${String(provider)}`,
        HttpStatus.BAD_REQUEST,
        'UNKNOWN_PAYMENT_PROVIDER',
      );
    }

    const appCfg = this.configService.get<AppConfig>('app');
    if (appCfg?.environment === 'production' && provider === PaymentProvider.MOCK) {
      throw new AppException(
        'MOCK payment provider is disabled in production.',
        HttpStatus.FORBIDDEN,
        'PROVIDER_NOT_PERMITTED',
      );
    }
    if (provider === PaymentProvider.RAZORPAY) {
      if (!appCfg?.razorpay?.keyId || !appCfg?.razorpay?.keySecret) {
        throw new AppException(
          'Payment provider RAZORPAY is currently unavailable: credentials are not configured.',
          HttpStatus.SERVICE_UNAVAILABLE,
          'PAYMENT_PROVIDER_UNAVAILABLE',
        );
      }
    }
    if (provider === PaymentProvider.CASHFREE) {
      if (!appCfg?.cashfree?.appId || !appCfg?.cashfree?.secretKey) {
        throw new AppException(
          'Payment provider CASHFREE is currently unavailable: credentials are not configured.',
          HttpStatus.SERVICE_UNAVAILABLE,
          'PAYMENT_PROVIDER_UNAVAILABLE',
        );
      }
    }

    const gateway = this.providers.get(provider);
    if (!gateway) {
      throw new AppException(
        `Payment provider ${provider} is currently unavailable.`,
        HttpStatus.SERVICE_UNAVAILABLE,
        'PAYMENT_PROVIDER_UNAVAILABLE',
      );
    }

    return gateway;
  }

  listRegisteredProviders(): PaymentProvider[] {
    return Array.from(this.providers.keys());
  }
}
