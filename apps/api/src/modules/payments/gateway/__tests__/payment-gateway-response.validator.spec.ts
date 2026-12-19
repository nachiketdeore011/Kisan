import { PaymentProvider } from '../../../../generated/prisma/client';
import { PaymentGatewayResponseValidator } from '../payment-gateway-response.validator';
import type { NormalizedGatewayResponse } from '../payment-gateway.interface';

describe('PaymentGatewayResponseValidator (unit)', () => {
  const validator = new PaymentGatewayResponseValidator();

  const validBase: NormalizedGatewayResponse = {
    provider: PaymentProvider.MOCK,
    providerOrderRef: 'mock_ord_1',
    providerTransactionRef: 'mock_txn_1',
    normalizedStatus: 'PENDING',
    amountPaise: 50000,
    currency: 'INR',
    safeFailureCode: null,
    safeFailureMessage: null,
    providerTimestamp: '2026-12-16T18:00:00.000Z',
    isAuthoritativelyVerified: false,
  };

  it('accepts a valid normalized initiation response', () => {
    expect(
      validator.validate(validBase, {
        expectedProvider: PaymentProvider.MOCK,
        expectedAmountPaise: 50000,
        expectedCurrency: 'INR',
        requireReference: true,
        isInitiation: true,
      }),
    ).toEqual(validBase);
  });

  it('rejects provider mismatch, unsupported currency, and amount mismatch', () => {
    expect(() =>
      validator.validate(
        { ...validBase, provider: PaymentProvider.RAZORPAY },
        {
          expectedProvider: PaymentProvider.MOCK,
          expectedAmountPaise: 50000,
          expectedCurrency: 'INR',
        },
      ),
    ).toThrow(/did not match the selected provider/);

    expect(() =>
      validator.validate(
        { ...validBase, currency: 'USD' },
        {
          expectedProvider: PaymentProvider.MOCK,
          expectedAmountPaise: 50000,
          expectedCurrency: 'INR',
        },
      ),
    ).toThrow(/unsupported currency/i);

    expect(() =>
      validator.validate(
        { ...validBase, amountPaise: 49900 },
        {
          expectedProvider: PaymentProvider.MOCK,
          expectedAmountPaise: 50000,
          expectedCurrency: 'INR',
        },
      ),
    ).toThrow(/does not match expected order amount/);
  });

  it('rejects missing references and bypass of authoritative verification during initiation', () => {
    expect(() =>
      validator.validate(
        { ...validBase, providerOrderRef: null, providerTransactionRef: null },
        {
          expectedProvider: PaymentProvider.MOCK,
          expectedAmountPaise: 50000,
          expectedCurrency: 'INR',
          requireReference: true,
        },
      ),
    ).toThrow(/missing required transaction references/);

    expect(() =>
      validator.validate(
        { ...validBase, normalizedStatus: 'SUCCESS', isAuthoritativelyVerified: true },
        {
          expectedProvider: PaymentProvider.MOCK,
          expectedAmountPaise: 50000,
          expectedCurrency: 'INR',
          isInitiation: true,
        },
      ),
    ).toThrow(/cannot bypass authoritative verification/);
  });
});
