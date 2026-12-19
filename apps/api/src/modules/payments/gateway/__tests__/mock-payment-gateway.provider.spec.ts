import { ConfigService } from '@nestjs/config';
import { PaymentMethod, PaymentProvider } from '../../../../generated/prisma/client';
import { MockPaymentGatewayProvider } from '../mock-payment-gateway.provider';
import type { GatewayInitiatePaymentRequest } from '../payment-gateway.interface';

function createMockConfig(
  environment = 'test',
  mockPaymentDefaultOutcome: 'CREATED' | 'PENDING' | 'SUCCESS' | 'FAILED' | 'EXPIRED' = 'CREATED',
): ConfigService {
  return {
    get: jest.fn((key: string) => {
      if (key === 'app') {
        return {
          environment,
          paymentProvider: PaymentProvider.MOCK,
          mockPaymentDefaultOutcome,
        };
      }
      return undefined;
    }),
  } as unknown as ConfigService;
}

describe('MockPaymentGatewayProvider (unit)', () => {
  const baseRequest: GatewayInitiatePaymentRequest = {
    internalPaymentId: 'pay-uuid-1',
    paymentReference: 'PAY-REF-001',
    paymentAttemptId: 'att-uuid-1',
    attemptNumber: 1,
    orderId: 'order-uuid-1',
    orderNumber: 'ORD-2026-0001',
    amountPaise: 125000,
    currency: 'INR',
    paymentMethod: PaymentMethod.UPI,
    idempotencyKey: 'idem-mock-1',
  };

  it('refuses instantiation in production environment', () => {
    expect(() => new MockPaymentGatewayProvider(createMockConfig('production'))).toThrow(
      /cannot be instantiated in production/,
    );
  });

  it('generates deterministic provider references and normalized CREATED response by default', async () => {
    const provider = new MockPaymentGatewayProvider(createMockConfig('test', 'CREATED'));

    const res1 = await provider.initiatePayment(baseRequest);
    const res2 = await provider.initiatePayment(baseRequest);

    expect(res1.provider).toBe(PaymentProvider.MOCK);
    expect(res1.normalizedStatus).toBe('CREATED');
    expect(res1.providerOrderRef).toBe('mock_ord_PAY-REF-001_a1');
    expect(res1.providerTransactionRef).toBe('mock_txn_PAY-REF-001_a1');
    expect(res1.amountPaise).toBe(125000);
    expect(res1.currency).toBe('INR');
    expect(res1.isAuthoritativelyVerified).toBe(false);
    expect(res2.providerOrderRef).toBe(res1.providerOrderRef);
    expect(res2.providerTransactionRef).toBe(res1.providerTransactionRef);
  });

  it('simulates PENDING, SUCCESS, FAILED, and EXPIRED initiation outcomes without authoritative verification', async () => {
    const provider = new MockPaymentGatewayProvider(createMockConfig('development'));

    provider.setFixtureBehavior('idem-mock-1', { outcome: 'PENDING' });
    const pendingRes = await provider.initiatePayment(baseRequest);
    expect(pendingRes.normalizedStatus).toBe('PENDING');
    expect(pendingRes.isAuthoritativelyVerified).toBe(false);

    provider.setFixtureBehavior('idem-mock-1', { outcome: 'SUCCESS' });
    const successInitRes = await provider.initiatePayment(baseRequest);
    expect(successInitRes.normalizedStatus).toBe('SUCCESS');
    expect(successInitRes.isAuthoritativelyVerified).toBe(false);

    provider.setFixtureBehavior('idem-mock-1', {
      outcome: 'FAILED',
      failureCode: 'BANK_DECLINE',
      failureMessage: 'Payment was declined by customer bank.',
    });
    const failedRes = await provider.initiatePayment(baseRequest);
    expect(failedRes.normalizedStatus).toBe('FAILED');
    expect(failedRes.safeFailureCode).toBe('BANK_DECLINE');
    expect(failedRes.safeFailureMessage).toBe('Payment was declined by customer bank.');
    expect(failedRes.providerTransactionRef).toBeNull();

    provider.setFixtureBehavior('idem-mock-1', { outcome: 'EXPIRED' });
    const expiredRes = await provider.initiatePayment(baseRequest);
    expect(expiredRes.normalizedStatus).toBe('EXPIRED');
    expect(expiredRes.safeFailureCode).toBe('MOCK_PAYMENT_EXPIRED');
    expect(expiredRes.providerTransactionRef).toBeNull();
  });

  it('supports fetchPayment and verifyPayment contract normalization', async () => {
    const provider = new MockPaymentGatewayProvider(createMockConfig('test'));

    const fetched = await provider.fetchPayment({
      internalPaymentId: 'pay-uuid-1',
      paymentAttemptId: 'att-uuid-1',
      providerOrderRef: 'mock_ord_PAY-REF-001_a1',
      providerTransactionRef: 'mock_txn_PAY-REF-001_a1',
    });
    expect(fetched.normalizedStatus).toBe('PENDING');
    expect(fetched.isAuthoritativelyVerified).toBe(false);

    const verified = await provider.verifyPayment({
      internalPaymentId: 'pay-uuid-1',
      paymentAttemptId: 'att-uuid-1',
      expectedAmountPaise: 125000,
      expectedCurrency: 'INR',
      providerOrderRef: 'mock_ord_PAY-REF-001_a1',
      providerTransactionRef: 'mock_txn_PAY-REF-001_a1',
    });
    expect(verified.normalizedStatus).toBe('SUCCESS');
    expect(verified.isAuthoritativelyVerified).toBe(true);
  });
});
