import type { ConfigService } from '@nestjs/config';
import {
  GuestOtpVerificationStatus,
  OrderStatus,
  PaymentAttemptStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
} from '../../../generated/prisma/client';
import type { StructuredLoggerService } from '../../../shared/logger/structured-logger.service';
import { MockPaymentGatewayProvider } from '../gateway/mock-payment-gateway.provider';
import { PaymentGatewayResponseValidator } from '../gateway/payment-gateway-response.validator';
import { PaymentGatewayRegistry } from '../gateway/payment-gateway.registry';
import type { PaymentGateway } from '../gateway/payment-gateway.interface';
import { PaymentAccessPolicy } from '../payment-access.policy';
import type { PaymentLifecycleService } from '../payment-lifecycle.service';
import type { PaymentRepository } from '../payment.repository';
import { PaymentService } from '../payment.service';

describe('PaymentService (unit)', () => {
  const customerActor = {
    kind: 'CUSTOMER' as const,
    userId: 'user-1',
    customerId: 'cust-1',
  };

  const mockLogger = {
    logStructured: jest.fn(),
  } as unknown as StructuredLoggerService;

  const mockConfigService = {
    get: jest.fn().mockReturnValue({
      environment: 'test',
      paymentProvider: PaymentProvider.MOCK,
      mockPaymentDefaultOutcome: 'CREATED',
    }),
  } as unknown as ConfigService;

  const responseValidator = new PaymentGatewayResponseValidator();

  function createRegistry(customGateway?: PaymentGateway): PaymentGatewayRegistry {
    const mockProvider = customGateway ?? new MockPaymentGatewayProvider(mockConfigService);
    return new PaymentGatewayRegistry(mockConfigService, [mockProvider]);
  }

  const mockLifecycle = {
    transitionStatus: jest.fn(),
  } as unknown as PaymentLifecycleService;

  it('rejects nonexistent order with ORDER_NOT_FOUND', async () => {
    const repo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb({})),
      lockOrderRowForPayment: jest.fn().mockResolvedValue(undefined),
      findOrderForPayment: jest.fn().mockResolvedValue(null),
    } as unknown as PaymentRepository;

    const service = new PaymentService(
      repo,
      mockLifecycle,
      new PaymentAccessPolicy(),
      createRegistry(),
      responseValidator,
      mockLogger,
    );

    await expect(
      service.initiatePayment(customerActor, 'idem-key-1', {
        orderId: 'order-missing',
        provider: PaymentProvider.MOCK,
      }),
    ).rejects.toThrow(/not found/i);
  });

  it('rejects cancelled order with ORDER_NOT_ELIGIBLE_FOR_PAYMENT', async () => {
    const repo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb({})),
      lockOrderRowForPayment: jest.fn().mockResolvedValue(undefined),
      findOrderForPayment: jest.fn().mockResolvedValue({
        id: 'order-1',
        orderNumber: 'ORD-1',
        customerId: 'cust-1',
        guestOtpVerificationStatus: GuestOtpVerificationStatus.NOT_REQUIRED,
        guestOtpVerificationRef: null,
        orderStatus: OrderStatus.CANCELLED,
        currency: 'INR',
        totalPayablePaise: 50000,
      }),
      findPaymentWithDetailsByIdempotencyKey: jest.fn().mockResolvedValue(null),
    } as unknown as PaymentRepository;

    const service = new PaymentService(
      repo,
      mockLifecycle,
      new PaymentAccessPolicy(),
      createRegistry(),
      responseValidator,
      mockLogger,
    );

    await expect(
      service.initiatePayment(customerActor, 'idem-key-2', {
        orderId: 'order-1',
        provider: PaymentProvider.MOCK,
      }),
    ).rejects.toThrow(/not eligible for payment/i);
  });

  it('rejects unavailable provider without silent fallback to MOCK', async () => {
    const repo = {
      runInTransaction: jest.fn(),
    } as unknown as PaymentRepository;

    const service = new PaymentService(
      repo,
      mockLifecycle,
      new PaymentAccessPolicy(),
      createRegistry(),
      responseValidator,
      mockLogger,
    );

    await expect(
      service.initiatePayment(customerActor, 'idem-key-unavail', {
        orderId: 'order-1',
        provider: PaymentProvider.RAZORPAY,
      }),
    ).rejects.toThrow(/currently unavailable/);
    expect(repo.runInTransaction).not.toHaveBeenCalled();
  });

  it('uses server-side totalPayablePaise, configured default provider, and omits sensitive fields', async () => {
    const createdPayment = {
      id: 'pay-1',
      paymentReference: 'PAY-ABC123',
      idempotencyKey: 'idem-key-3',
      orderId: 'order-1',
      customerId: 'cust-1',
      provider: PaymentProvider.MOCK,
      paymentMethod: PaymentMethod.UPI,
      status: PaymentStatus.CREATED,
      currency: 'INR',
      expectedAmountPaise: 125050,
      capturedAmountPaise: 0,
      refundedAmountPaise: 0,
      gatewayPaymentRef: 'secret_gw_pay',
      gatewayOrderRef: 'secret_gw_ord',
      failureCode: 'INTERNAL_CODE',
      safeFailureMessage: null,
      safeMetadata: { internalTag: 'do-not-expose' },
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: {
        id: 'order-1',
        orderNumber: 'ORD-1',
        customerId: 'cust-1',
        guestOtpVerificationStatus: GuestOtpVerificationStatus.NOT_REQUIRED,
        guestOtpVerificationRef: null,
      },
      attempts: [],
      statusHistory: [],
    };

    const txMock = {
      payment: {
        create: jest.fn().mockResolvedValue({ id: 'pay-1' }),
      },
      paymentStatusHistory: {
        create: jest.fn().mockResolvedValue({ id: 'hist-1' }),
      },
    };

    const repo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      lockOrderRowForPayment: jest.fn().mockResolvedValue(undefined),
      findOrderForPayment: jest.fn().mockResolvedValue({
        id: 'order-1',
        orderNumber: 'ORD-1',
        customerId: 'cust-1',
        guestOtpVerificationStatus: GuestOtpVerificationStatus.NOT_REQUIRED,
        guestOtpVerificationRef: null,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        currency: 'INR',
        totalPayablePaise: 125050,
      }),
      findPaymentWithDetailsByIdempotencyKey: jest.fn().mockResolvedValue(null),
      findBlockingPaymentByOrderId: jest.fn().mockResolvedValue(null),
      findPaymentWithDetailsById: jest.fn().mockResolvedValue(createdPayment),
    } as unknown as PaymentRepository;

    const service = new PaymentService(
      repo,
      mockLifecycle,
      new PaymentAccessPolicy(),
      createRegistry(),
      responseValidator,
      mockLogger,
    );

    const result = await service.initiatePayment(customerActor, 'idem-key-3', {
      orderId: 'order-1',
      paymentMethod: PaymentMethod.UPI,
    });

    expect(result.created).toBe(true);
    expect(result.payment.provider).toBe(PaymentProvider.MOCK);
    expect(result.payment.expectedAmountPaise).toBe(125050);
    expect(txMock.payment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        provider: PaymentProvider.MOCK,
        expectedAmountPaise: 125050,
        currency: 'INR',
      }),
    });
    expect((result.payment as unknown as Record<string, unknown>).safeMetadata).toBeUndefined();
    expect(
      (result.payment as unknown as Record<string, unknown>).gatewayPaymentRef,
    ).toBeUndefined();
  });

  it('persists provider references on attempt initiation without marking payment CAPTURED on SUCCESS initiation', async () => {
    const mockProvider = new MockPaymentGatewayProvider(mockConfigService);
    mockProvider.setFixtureBehavior('idem-key-success-init', { outcome: 'SUCCESS' });

    const paymentRecord = {
      id: 'pay-2',
      paymentReference: 'PAY-INIT-1',
      idempotencyKey: 'idem-key-success-init',
      orderId: 'order-2',
      customerId: 'cust-1',
      provider: PaymentProvider.MOCK,
      paymentMethod: PaymentMethod.UPI,
      status: PaymentStatus.CREATED,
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
      order: {
        id: 'order-2',
        orderNumber: 'ORD-2',
        customerId: 'cust-1',
        guestOtpVerificationStatus: GuestOtpVerificationStatus.NOT_REQUIRED,
        guestOtpVerificationRef: null,
      },
      attempts: [],
      statusHistory: [],
    };

    const persistedAttempt = {
      id: 'att-1',
      paymentId: 'pay-2',
      attemptNumber: 1,
      provider: PaymentProvider.MOCK,
      providerOrderRef: 'mock_ord_PAY-INIT-1_a1',
      providerPaymentRef: 'mock_txn_PAY-INIT-1_a1',
      attemptStatus: PaymentAttemptStatus.PENDING,
      requestedAmountPaise: 50000,
      currency: 'INR',
      failureCode: null,
      safeFailureMessage: null,
      startedAt: new Date(),
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const txMock = {
      paymentAttempt: {
        create: jest.fn().mockResolvedValue({
          ...persistedAttempt,
          providerOrderRef: null,
          providerPaymentRef: null,
          attemptStatus: PaymentAttemptStatus.INITIATED,
        }),
      },
    };

    const updateAttemptMock = jest.fn().mockResolvedValue({ count: 1 });
    const setGatewayOrderRefMock = jest.fn().mockResolvedValue({ count: 1 });

    const repo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      lockPaymentRowForUpdate: jest.fn().mockResolvedValue(undefined),
      findPaymentWithDetailsById: jest.fn().mockResolvedValue(paymentRecord),
      updateAttempt: updateAttemptMock,
      setPaymentGatewayOrderRefIfAbsent: setGatewayOrderRefMock,
      findAttemptById: jest.fn().mockResolvedValue(persistedAttempt),
    } as unknown as PaymentRepository;

    const service = new PaymentService(
      repo,
      mockLifecycle,
      new PaymentAccessPolicy(),
      createRegistry(mockProvider),
      responseValidator,
      mockLogger,
    );

    const attempt = await service.createAttempt(customerActor, 'pay-2', {});

    expect(attempt.attemptStatus).toBe(PaymentAttemptStatus.PENDING);
    expect(updateAttemptMock).toHaveBeenCalledWith(
      'att-1',
      [PaymentAttemptStatus.INITIATED],
      expect.objectContaining({
        attemptStatus: PaymentAttemptStatus.PENDING,
        providerOrderRef: 'mock_ord_PAY-INIT-1_a1',
        providerPaymentRef: 'mock_txn_PAY-INIT-1_a1',
      }),
      txMock,
    );
    expect(setGatewayOrderRefMock).toHaveBeenCalledWith('pay-2', 'mock_ord_PAY-INIT-1_a1', txMock);
    expect(mockLifecycle.transitionStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: 'pay-2',
        toStatus: PaymentStatus.PENDING,
      }),
      txMock,
    );
    expect(mockLifecycle.transitionStatus).not.toHaveBeenCalledWith(
      expect.objectContaining({
        toStatus: PaymentStatus.CAPTURED,
      }),
      expect.anything(),
    );
  });

  it('handles provider amount mismatch, timeout, and raw exceptions safely', async () => {
    const paymentRecord = {
      id: 'pay-3',
      paymentReference: 'PAY-ERR-1',
      idempotencyKey: 'idem-err-1',
      orderId: 'order-3',
      customerId: 'cust-1',
      provider: PaymentProvider.MOCK,
      paymentMethod: PaymentMethod.UPI,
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
      order: {
        id: 'order-3',
        orderNumber: 'ORD-3',
        customerId: 'cust-1',
        guestOtpVerificationStatus: GuestOtpVerificationStatus.NOT_REQUIRED,
        guestOtpVerificationRef: null,
      },
      attempts: [],
      statusHistory: [],
    };

    const makeRepo = () => {
      const updateAttemptMock = jest.fn().mockResolvedValue({ count: 1 });
      const repo = {
        runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) =>
          cb({
            paymentAttempt: {
              create: jest.fn().mockResolvedValue({
                id: 'att-err-1',
                paymentId: 'pay-3',
                attemptNumber: 1,
                provider: PaymentProvider.MOCK,
                providerOrderRef: null,
                providerPaymentRef: null,
                attemptStatus: PaymentAttemptStatus.INITIATED,
                requestedAmountPaise: 50000,
                currency: 'INR',
                startedAt: new Date(),
                completedAt: null,
              }),
            },
          }),
        ),
        lockPaymentRowForUpdate: jest.fn().mockResolvedValue(undefined),
        findPaymentWithDetailsById: jest.fn().mockResolvedValue(paymentRecord),
        updateAttempt: updateAttemptMock,
      } as unknown as PaymentRepository;

      return { repo, updateAttemptMock };
    };

    // 1. Amount mismatch
    const mismatchProvider = new MockPaymentGatewayProvider(mockConfigService);
    mismatchProvider.setFixtureBehavior('idem-err-1', {
      outcome: 'CREATED',
      overrideAmountPaise: 99999,
    });
    const { repo: mismatchRepo, updateAttemptMock: mismatchUpdate } = makeRepo();
    const mismatchService = new PaymentService(
      mismatchRepo,
      mockLifecycle,
      new PaymentAccessPolicy(),
      createRegistry(mismatchProvider),
      responseValidator,
      mockLogger,
    );

    await expect(mismatchService.createAttempt(customerActor, 'pay-3', {})).rejects.toThrow(
      /does not match expected order amount/i,
    );
    expect(mismatchUpdate).toHaveBeenCalledWith(
      'att-err-1',
      [PaymentAttemptStatus.INITIATED],
      expect.objectContaining({
        attemptStatus: PaymentAttemptStatus.FAILED,
        failureCode: 'PAYMENT_AMOUNT_MISMATCH',
      }),
    );

    // 2. Gateway timeout
    const timeoutProvider = new MockPaymentGatewayProvider(mockConfigService);
    const timeoutErr = Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' });
    timeoutProvider.setFixtureBehavior('idem-err-1', {
      outcome: 'FAILED',
      throwError: timeoutErr,
    });
    const { repo: timeoutRepo, updateAttemptMock: timeoutUpdate } = makeRepo();
    const timeoutService = new PaymentService(
      timeoutRepo,
      mockLifecycle,
      new PaymentAccessPolicy(),
      createRegistry(timeoutProvider),
      responseValidator,
      mockLogger,
    );

    await expect(timeoutService.createAttempt(customerActor, 'pay-3', {})).rejects.toThrow(
      /timed out/i,
    );
    expect(timeoutUpdate).toHaveBeenCalledWith(
      'att-err-1',
      [PaymentAttemptStatus.INITIATED],
      expect.objectContaining({
        attemptStatus: PaymentAttemptStatus.FAILED,
        failureCode: 'PAYMENT_GATEWAY_TIMEOUT',
      }),
    );

    // 3. Unexpected exception does not leak raw internal error
    const crashProvider = new MockPaymentGatewayProvider(mockConfigService);
    crashProvider.setFixtureBehavior('idem-err-1', {
      outcome: 'FAILED',
      throwError: new Error('SECRET_GATEWAY_TOKEN_LEAK'),
    });
    const { repo: crashRepo, updateAttemptMock: crashUpdate } = makeRepo();
    const crashService = new PaymentService(
      crashRepo,
      mockLifecycle,
      new PaymentAccessPolicy(),
      createRegistry(crashProvider),
      responseValidator,
      mockLogger,
    );

    await expect(crashService.createAttempt(customerActor, 'pay-3', {})).rejects.toThrow(
      /could not initiate the payment/i,
    );
    expect(crashUpdate).toHaveBeenCalledWith(
      'att-err-1',
      [PaymentAttemptStatus.INITIATED],
      expect.objectContaining({
        attemptStatus: PaymentAttemptStatus.FAILED,
        failureCode: 'PAYMENT_GATEWAY_ERROR',
      }),
    );
    expect(crashUpdate.mock.calls[0][2].safeFailureMessage).not.toContain(
      'SECRET_GATEWAY_TOKEN_LEAK',
    );
  });

  it('verifies payment via gateway and confirms order without altering unverified state', async () => {
    const attemptRow = {
      id: 'att-ver-1',
      paymentId: 'pay-ver-1',
      attemptNumber: 1,
      provider: PaymentProvider.MOCK,
      providerOrderRef: 'mock_ord_PAY-VER-1_a1',
      providerPaymentRef: 'mock_txn_PAY-VER-1_a1',
      attemptStatus: PaymentAttemptStatus.PENDING,
      requestedAmountPaise: 50000,
      currency: 'INR',
      failureCode: null,
      safeFailureMessage: null,
      safeMetadata: null,
      startedAt: new Date(),
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const paymentBefore = {
      id: 'pay-ver-1',
      paymentReference: 'PAY-VER-1',
      idempotencyKey: 'idem-ver-1',
      orderId: 'order-ver-1',
      customerId: 'cust-1',
      provider: PaymentProvider.MOCK,
      paymentMethod: PaymentMethod.UPI,
      status: PaymentStatus.PENDING,
      currency: 'INR',
      expectedAmountPaise: 50000,
      capturedAmountPaise: 0,
      refundedAmountPaise: 0,
      gatewayPaymentRef: null,
      gatewayOrderRef: 'mock_ord_PAY-VER-1_a1',
      failureCode: null,
      safeFailureMessage: null,
      safeMetadata: null,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      order: {
        id: 'order-ver-1',
        orderNumber: 'ORD-VER-1',
        orderStatus: OrderStatus.PENDING_PAYMENT,
        customerId: 'cust-1',
        guestOtpVerificationStatus: GuestOtpVerificationStatus.NOT_REQUIRED,
        guestOtpVerificationRef: null,
      },
      attempts: [attemptRow],
      statusHistory: [],
    };

    const paymentAfter = {
      ...paymentBefore,
      status: PaymentStatus.CAPTURED,
      capturedAmountPaise: 50000,
      gatewayPaymentRef: 'mock_txn_PAY-VER-1_a1',
      attempts: [{ ...attemptRow, attemptStatus: PaymentAttemptStatus.CAPTURED }],
    };

    const unverifiedProvider: PaymentGateway = {
      provider: PaymentProvider.MOCK,
      initiatePayment: jest.fn(),
      fetchPayment: jest.fn(),
      verifyPayment: jest.fn().mockResolvedValue({
        provider: PaymentProvider.MOCK,
        providerOrderRef: 'mock_ord_PAY-VER-1_a1',
        providerTransactionRef: 'mock_txn_PAY-VER-1_a1',
        normalizedStatus: 'SUCCESS',
        amountPaise: 50000,
        currency: 'INR',
        safeFailureCode: null,
        safeFailureMessage: null,
        providerTimestamp: '2026-12-16T18:00:00.000Z',
        isAuthoritativelyVerified: false,
      }),
      normalizeResponse: jest.fn(),
      initiateRefund: jest.fn(),
    };

    const txMock = {};
    const confirmOrderMock = jest.fn().mockResolvedValue(true);
    const transitionMock = jest.fn().mockResolvedValue({});

    const unverifiedRepo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      lockPaymentRowForUpdate: jest.fn(),
      findPaymentWithDetailsById: jest.fn().mockResolvedValue(paymentBefore),
      updateAttempt: jest.fn().mockResolvedValue({ count: 1 }),
      confirmOrderFromVerifiedPayment: confirmOrderMock,
    } as unknown as PaymentRepository;

    const unverifiedService = new PaymentService(
      unverifiedRepo,
      { transitionStatus: transitionMock } as unknown as PaymentLifecycleService,
      new PaymentAccessPolicy(),
      createRegistry(unverifiedProvider),
      responseValidator,
      mockLogger,
    );

    await expect(
      unverifiedService.verifyAndApplyAttemptResult('pay-ver-1', 'att-ver-1'),
    ).rejects.toThrow(/Authoritative gateway verification proof is required/);
    expect(transitionMock).not.toHaveBeenCalled();
    expect(confirmOrderMock).not.toHaveBeenCalled();

    // Verified success flow marks CAPTURED + confirms order
    const verifiedProvider = new MockPaymentGatewayProvider(mockConfigService);
    const verifiedRepo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      lockPaymentRowForUpdate: jest.fn(),
      findPaymentWithDetailsById: jest
        .fn()
        .mockResolvedValueOnce(paymentBefore)
        .mockResolvedValueOnce(paymentAfter),
      updateAttempt: jest.fn().mockResolvedValue({ count: 1 }),
      confirmOrderFromVerifiedPayment: confirmOrderMock,
    } as unknown as PaymentRepository;

    const verifiedService = new PaymentService(
      verifiedRepo,
      { transitionStatus: transitionMock } as unknown as PaymentLifecycleService,
      new PaymentAccessPolicy(),
      createRegistry(verifiedProvider),
      responseValidator,
      mockLogger,
    );

    const verifiedRes = await verifiedService.verifyAndApplyAttemptResult('pay-ver-1', 'att-ver-1');
    expect(verifiedRes.status).toBe(PaymentStatus.CAPTURED);
    expect(verifiedRes.capturedAmountPaise).toBe(50000);
    expect(confirmOrderMock).toHaveBeenCalledWith('order-ver-1', 'PAY-VER-1', txMock);
  });

  it('expires and cancels active payments along with open attempts', async () => {
    const txMock = {};
    const openAttempt = {
      id: 'att-exp-1',
      attemptStatus: PaymentAttemptStatus.PENDING,
    };
    const updateAttemptMock = jest.fn().mockResolvedValue({ count: 1 });
    const transitionMock = jest.fn().mockResolvedValue({});

    const repo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      lockPaymentRowForUpdate: jest.fn(),
      listAttemptsByPaymentId: jest.fn().mockResolvedValue([openAttempt]),
      updateAttempt: updateAttemptMock,
      findPaymentWithDetailsById: jest.fn().mockResolvedValue({
        id: 'pay-exp-1',
        paymentReference: 'PAY-EXP-1',
        orderId: 'order-exp-1',
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
        status: PaymentStatus.EXPIRED,
        currency: 'INR',
        expectedAmountPaise: 50000,
        capturedAmountPaise: 0,
        refundedAmountPaise: 0,
        safeFailureMessage: 'Payment window expired before completion.',
        completedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
        order: {
          id: 'order-exp-1',
          orderNumber: 'ORD-EXP-1',
          orderStatus: OrderStatus.PENDING_PAYMENT,
          customerId: 'cust-1',
          guestOtpVerificationStatus: GuestOtpVerificationStatus.NOT_REQUIRED,
          guestOtpVerificationRef: null,
        },
        attempts: [],
        statusHistory: [],
      }),
    } as unknown as PaymentRepository;

    const service = new PaymentService(
      repo,
      { transitionStatus: transitionMock } as unknown as PaymentLifecycleService,
      new PaymentAccessPolicy(),
      createRegistry(),
      responseValidator,
      mockLogger,
    );

    const expired = await service.expirePayment('pay-exp-1');
    expect(expired.status).toBe(PaymentStatus.EXPIRED);
    expect(updateAttemptMock).toHaveBeenCalledWith(
      'att-exp-1',
      expect.any(Array),
      expect.objectContaining({ attemptStatus: PaymentAttemptStatus.EXPIRED }),
      txMock,
    );

    const cancelled = await service.cancelPayment('pay-exp-1');
    expect(cancelled).toBeDefined();
    expect(transitionMock).toHaveBeenCalledWith(
      expect.objectContaining({ paymentId: 'pay-exp-1', toStatus: PaymentStatus.CANCELLED }),
      txMock,
    );
  });
});
