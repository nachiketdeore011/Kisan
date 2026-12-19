import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppException } from '../../../common/exceptions/app.exception';
import type { AppConfig } from '../../../config/app.config';
import { PaymentProvider } from '../../../generated/prisma/client';
import { PAYMENT_WEBHOOK_ADAPTERS, type PaymentWebhookAdapter } from './payment-webhook.interface';

@Injectable()
export class PaymentWebhookRegistry {
  private readonly adaptersByWireId = new Map<string, PaymentWebhookAdapter>();

  constructor(
    private readonly configService: ConfigService,
    @Inject(PAYMENT_WEBHOOK_ADAPTERS) registeredAdapters: PaymentWebhookAdapter[],
  ) {
    const appCfg = this.configService.get<AppConfig>('app');
    const isProduction = appCfg?.environment === 'production';

    for (const adapter of registeredAdapters) {
      if (isProduction && adapter.provider === PaymentProvider.MOCK) {
        throw new Error('Mock webhook adapter cannot be registered in production.');
      }

      const wireKey = adapter.wireProviderId.trim().toLowerCase();
      if (this.adaptersByWireId.has(wireKey)) {
        throw new Error(`Duplicate webhook adapter registration: ${wireKey}`);
      }
      this.adaptersByWireId.set(wireKey, adapter);
    }
  }

  getEnabledAdapter(rawWireProvider: string): PaymentWebhookAdapter {
    const wireKey = rawWireProvider.trim().toLowerCase();
    const adapter = this.adaptersByWireId.get(wireKey);
    const appCfg = this.configService.get<AppConfig>('app');

    if (!adapter) {
      throw new AppException(
        'Webhook provider not found',
        HttpStatus.NOT_FOUND,
        'WEBHOOK_PROVIDER_NOT_FOUND',
      );
    }

    if (appCfg?.environment === 'production' && adapter.provider === PaymentProvider.MOCK) {
      throw new AppException(
        'Webhook provider not found',
        HttpStatus.NOT_FOUND,
        'WEBHOOK_PROVIDER_NOT_FOUND',
      );
    }

    // Only accept webhook events for the currently configured active provider
    if (appCfg?.paymentProvider && adapter.provider !== appCfg.paymentProvider) {
      throw new AppException(
        'Webhook provider not found',
        HttpStatus.NOT_FOUND,
        'WEBHOOK_PROVIDER_NOT_FOUND',
      );
    }

    return adapter;
  }

  listEnabledProviders(): string[] {
    return Array.from(this.adaptersByWireId.keys());
  }
}
