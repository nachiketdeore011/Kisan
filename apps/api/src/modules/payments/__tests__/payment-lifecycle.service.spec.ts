import type { PrismaService } from '../../../database/prisma.service';
import {
  PaymentProvider,
  PaymentStatus,
  PaymentStatusChangeSource,
} from '../../../generated/prisma/client';
import { PaymentLifecycleService } from '../payment-lifecycle.service';

describe('PaymentLifecycleService', () => {
  const basePayment = {
    id: 'pay-1',
    paymentReference: 'PAY-123',
    idempotencyKey: 'idem-1',
    orderId: 'order-1',
    customerId: 'cust-1',
    provider: PaymentProvider.MOCK,
    paymentMethod: null,
    status: PaymentStatus.PENDING,
    currency: 'INR',
    expectedAmountPaise: 50000,
    capturedAmountPaise: 0,
    refundedAmountPaise: 0,
    gatewayPaymentRef: null,
    gatewayOrderRef: null,
    failureCode: null,
    safeFailureMessage: null,
    safeMetadata: null,
    completedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  it('permits valid state transitions and rejects invalid ones', () => {
    const service = new PaymentLifecycleService({} as PrismaService);

    expect(service.isTransitionAllowed(PaymentStatus.CREATED, PaymentStatus.PENDING)).toBe(true);
    expect(service.isTransitionAllowed(PaymentStatus.PENDING, PaymentStatus.AUTHORIZED)).toBe(true);
    expect(service.isTransitionAllowed(PaymentStatus.AUTHORIZED, PaymentStatus.CAPTURED)).toBe(
      true,
    );
    expect(
      service.isTransitionAllowed(PaymentStatus.CAPTURED, PaymentStatus.PARTIALLY_REFUNDED),
    ).toBe(true);

    expect(service.isTransitionAllowed(PaymentStatus.CREATED, PaymentStatus.REFUNDED)).toBe(false);
    expect(service.isTransitionAllowed(PaymentStatus.FAILED, PaymentStatus.CAPTURED)).toBe(false);
    expect(service.isTransitionAllowed(PaymentStatus.CANCELLED, PaymentStatus.CAPTURED)).toBe(
      false,
    );
    expect(service.isTransitionAllowed(PaymentStatus.REFUNDED, PaymentStatus.CAPTURED)).toBe(false);
  });

  it('rejects marking payment CAPTURED without authoritative gateway/webhook evidence', async () => {
    const txMock = {
      payment: {
        findUnique: jest.fn().mockResolvedValue(basePayment),
        updateMany: jest.fn(),
        findUniqueOrThrow: jest.fn(),
      },
      paymentStatusHistory: {
        create: jest.fn(),
      },
    };
    const prismaMock = {
      $transaction: jest.fn((cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
    } as unknown as PrismaService;

    const service = new PaymentLifecycleService(prismaMock);

    await expect(
      service.transitionStatus({
        paymentId: 'pay-1',
        toStatus: PaymentStatus.CAPTURED,
        changeSource: PaymentStatusChangeSource.BACKEND,
        reason: 'Frontend claimed payment succeeded',
      }),
    ).rejects.toThrow(/Authoritative gateway verification evidence is required/);

    expect(txMock.payment.updateMany).not.toHaveBeenCalled();
    expect(txMock.paymentStatusHistory.create).not.toHaveBeenCalled();
  });

  it('rejects verified capture when verified amount mismatches expectedAmountPaise', async () => {
    const txMock = {
      payment: {
        findUnique: jest.fn().mockResolvedValue(basePayment),
        updateMany: jest.fn(),
      },
      paymentStatusHistory: {
        create: jest.fn(),
      },
    };
    const prismaMock = {
      $transaction: jest.fn((cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
    } as unknown as PrismaService;

    const service = new PaymentLifecycleService(prismaMock);

    await expect(
      service.transitionStatus({
        paymentId: 'pay-1',
        toStatus: PaymentStatus.CAPTURED,
        changeSource: PaymentStatusChangeSource.WEBHOOK,
        reason: 'Gateway webhook mismatch',
        verifiedEvidence: {
          changeSource: PaymentStatusChangeSource.WEBHOOK,
          gatewayPaymentRef: 'gw_pay_1',
          verifiedAmountPaise: 40000,
        },
      }),
    ).rejects.toThrow(/does not match/);
  });

  it('records PaymentStatusHistory atomically on valid verified transition', async () => {
    const capturedPayment = {
      ...basePayment,
      status: PaymentStatus.CAPTURED,
      capturedAmountPaise: 50000,
      gatewayPaymentRef: 'gw_pay_1',
    };
    const txMock = {
      payment: {
        findUnique: jest.fn().mockResolvedValue(basePayment),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(capturedPayment),
      },
      paymentStatusHistory: {
        create: jest.fn().mockResolvedValue({ id: 'hist-1' }),
      },
    };
    const prismaMock = {
      $transaction: jest.fn((cb: (tx: typeof txMock) => Promise<unknown>) => cb(txMock)),
    } as unknown as PrismaService;

    const service = new PaymentLifecycleService(prismaMock);

    const updated = await service.transitionStatus({
      paymentId: 'pay-1',
      toStatus: PaymentStatus.CAPTURED,
      changeSource: PaymentStatusChangeSource.PAYMENT_GATEWAY,
      reason: 'Verified capture',
      verifiedEvidence: {
        changeSource: PaymentStatusChangeSource.PAYMENT_GATEWAY,
        gatewayPaymentRef: 'gw_pay_1',
        verifiedAmountPaise: 50000,
      },
    });

    expect(updated.status).toBe(PaymentStatus.CAPTURED);
    expect(txMock.paymentStatusHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        paymentId: 'pay-1',
        previousStatus: PaymentStatus.PENDING,
        newStatus: PaymentStatus.CAPTURED,
        changeSource: PaymentStatusChangeSource.PAYMENT_GATEWAY,
      }),
    });
  });
});
