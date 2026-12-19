import { ConfigService } from '@nestjs/config';
import { PaymentProvider } from '../../../../generated/prisma/client';
import { MockPaymentGatewayProvider } from '../mock-payment-gateway.provider';
import type { PaymentGateway } from '../payment-gateway.interface';
import { PaymentGatewayRegistry } from '../payment-gateway.registry';

function createConfigService(overrides: Record<string, unknown>): ConfigService {
  return {
    get: jest.fn((key: string) => {
      if (key === 'app') {
        return {
          environment: 'test',
          paymentProvider: PaymentProvider.MOCK,
          mockPaymentDefaultOutcome: 'CREATED',
          ...overrides,
        };
      }
      return undefined;
    }),
  } as unknown as ConfigService;
}

describe('PaymentGatewayRegistry (unit)', () => {
  it('selects configured MOCK provider in development and test environments', () => {
    for (const environment of ['development', 'test']) {
      const config = createConfigService({
        environment,
        paymentProvider: PaymentProvider.MOCK,
      });
      const mockGateway = new MockPaymentGatewayProvider(config);
      const registry = new PaymentGatewayRegistry(config, [mockGateway]);

      expect(() => registry.onModuleInit()).not.toThrow();
      expect(registry.getDefaultProvider()).toBe(mockGateway);
      expect(registry.listRegisteredProviders()).toEqual([PaymentProvider.MOCK]);
    }
  });

  it('rejects unknown provider identifiers', () => {
    const config = createConfigService({
      environment: 'test',
      paymentProvider: 'STRIPE_UNKNOWN' as PaymentProvider,
    });
    const registry = new PaymentGatewayRegistry(config, []);

    expect(() => registry.getConfiguredProviderCode()).toThrow(
      /Unknown configured payment provider/,
    );
    expect(() => registry.getProvider('UNKNOWN_PROVIDER' as PaymentProvider)).toThrow(
      /Unknown payment provider/,
    );
  });

  it('does not silently fall back to MOCK when configured provider is unavailable', () => {
    const config = createConfigService({
      environment: 'test',
      paymentProvider: PaymentProvider.RAZORPAY,
    });
    const mockGateway = new MockPaymentGatewayProvider(config);
    const registry = new PaymentGatewayRegistry(config, [mockGateway]);

    expect(() => registry.getDefaultProvider()).toThrow(/currently unavailable/);
    expect(() => registry.getProvider(PaymentProvider.RAZORPAY)).toThrow(/currently unavailable/);
  });

  it('prohibits MOCK provider registration and configuration in production', () => {
    const prodConfigWithMock = createConfigService({
      environment: 'production',
      paymentProvider: PaymentProvider.MOCK,
    });

    const devMock = new MockPaymentGatewayProvider(createConfigService({ environment: 'test' }));

    expect(() => new PaymentGatewayRegistry(prodConfigWithMock, [devMock])).toThrow(
      /cannot be registered in production/,
    );

    const prodRegistry = new PaymentGatewayRegistry(prodConfigWithMock, []);
    expect(() => prodRegistry.onModuleInit()).toThrow(/prohibited in production/);
    expect(() => prodRegistry.getProvider(PaymentProvider.MOCK)).toThrow(/disabled in production/);
  });

  it('rejects duplicate provider registrations', () => {
    const config = createConfigService({ environment: 'test' });
    const mockGateway = new MockPaymentGatewayProvider(config);
    const duplicateGateway = { provider: PaymentProvider.MOCK } as PaymentGateway;

    expect(() => new PaymentGatewayRegistry(config, [mockGateway, duplicateGateway])).toThrow(
      /Duplicate payment gateway provider registration/,
    );
  });
});
