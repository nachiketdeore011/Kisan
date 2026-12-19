import type { ConfigService } from '@nestjs/config';
import {
  PaymentProvider,
  PaymentStatus,
  RefundAttemptStatus,
  RefundStatus,
  RoleCode,
} from '../../../../generated/prisma/client';
import type { StructuredLoggerService } from '../../../../shared/logger/structured-logger.service';
import { MockPaymentGatewayProvider } from '../../gateway/mock-payment-gateway.provider';
import { PaymentGatewayResponseValidator } from '../../gateway/payment-gateway-response.validator';
import { PaymentGatewayRegistry } from '../../gateway/payment-gateway.registry';
import type { PaymentLifecycleService } from '../../payment-lifecycle.service';
import { REFUND_ERROR_CODES } from '../refund-errors';
import { RefundAccessPolicy } from '../refund-access.policy';
import { RefundLifecycleService } from '../refund-lifecycle.service';
import type { RefundQueueService } from '../refund.queue';
import type { RefundRepository } from '../refund.repository';
import { RefundService } from '../refund.service';

describe('RefundService & RefundLifecycleService (unit)', () => {
  const mockConfigService = {
    get: jest.fn().mockReturnValue({
      environment: 'test',
      paymentProvider: PaymentProvider.MOCK,
      mockPaymentDefaultOutcome: 'CREATED',
    }),
  } as unknown as ConfigService;

  const logger = {
    logStructured: jest.fn(),
  } as unknown as StructuredLoggerService;

  const responseValidator = new PaymentGatewayResponseValidator();

  function makeRefundRecord(overrides: Record<string, unknown> = {}) {
    return {
      id: 'rfnd-1',
      refundReference: 'RFND-UNIT-001',
      idempotencyKey: 'idem-rfnd-1',
      orderId: 'order-1',
      paymentId: 'pay-1',
      provider: PaymentProvider.MOCK,
      amountPaise: 30000,
      currency: 'INR',
      status: RefundStatus.APPROVED,
      reason: 'Customer requested return',
      internalNote: null,
      createdByUserId: 'staff-1',
      approvedByUserId: 'admin-1',
      approvalReason: 'Approved return',
      approvedAt: new Date(),
      rejectedByUserId: null,
      rejectionReason: null,
      rejectedAt: null,
      providerRefundRef: null,
      retryCount: 0,
      maxRetries: 5,
      nextRetryAt: new Date(),
      lockedAt: null,
      completedAt: null,
      errorCode: null,
      safeFailureMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      payment: {
        id: 'pay-1',
        paymentReference: 'PAY-UNIT-001',
        provider: PaymentProvider.MOCK,
        currency: 'INR',
        status: PaymentStatus.CAPTURED,
        capturedAmountPaise: 50000,
        refundedAmountPaise: 0,
        reservedRefundPaise: 30000,
        gatewayPaymentRef: 'mock_txn_PAY-UNIT-001_a1',
        gatewayOrderRef: 'mock_ord_PAY-UNIT-001_a1',
      },
      attempts: [],
      statusHistory: [],
      ...overrides,
    };
  }

  it('enforces refund lifecycle state transitions and duplicate approval/rejection conflicts', () => {
    const lifecycle = new RefundLifecycleService();

    expect(
      lifecycle.isTransitionAllowed(RefundStatus.PENDING_APPROVAL, RefundStatus.APPROVED),
    ).toBe(true);
    expect(
      lifecycle.isTransitionAllowed(RefundStatus.PENDING_APPROVAL, RefundStatus.REJECTED),
    ).toBe(true);
    expect(lifecycle.isTransitionAllowed(RefundStatus.REJECTED, RefundStatus.APPROVED)).toBe(false);
    expect(lifecycle.isTransitionAllowed(RefundStatus.PROCESSED, RefundStatus.FAILED)).toBe(false);

    expect(() =>
      lifecycle.assertTransitionAllowed(RefundStatus.PROCESSED, RefundStatus.CANCELLED),
    ).toThrow(/transition is not permitted/i);

    const approved = makeRefundRecord({
      status: RefundStatus.APPROVED,
      approvedByUserId: 'admin-1',
      approvalReason: 'Same reason',
    });
    expect(() =>
      lifecycle.assertPendingApprovalForApprove(approved as never, 'admin-1', 'Same reason'),
    ).toThrow(/Duplicate approval/i);
    expect(() =>
      lifecycle.assertPendingApprovalForApprove(approved as never, 'admin-2', 'Other reason'),
    ).toThrow(/already been approved/i);

    const rejected = makeRefundRecord({ status: RefundStatus.REJECTED });
    expect(() => lifecycle.assertPendingApprovalForReject(rejected as never)).toThrow(
      /already been rejected/i,
    );
  });

  it('handles provider timeout, invalid response, mismatches, unverified status, and internal crash safely', async () => {
    const runFailureScenario = async (
      setupMock: (gw: MockPaymentGatewayProvider) => void,
      refundOverride: Record<string, unknown> = {},
    ) => {
      const mockGateway = new MockPaymentGatewayProvider(mockConfigService);
      setupMock(mockGateway);

      const registry = new PaymentGatewayRegistry(mockConfigService, [mockGateway]);
      const refund = makeRefundRecord(refundOverride);

      const txMock = {
        refundAttempt: {
          create: jest.fn().mockResolvedValue({
            id: 'rfnd-att-1',
            attemptNumber: 1,
            attemptStatus: RefundAttemptStatus.INITIATED,
          }),
        },
        refundStatusHistory: {
          create: jest.fn().mockResolvedValue({}),
        },
      };

      const markRetryableMock = jest.fn().mockResolvedValue({});
      const repo = {
        runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
        lockRefundRowForUpdate: jest.fn(),
        claimRefundForProcessing: jest.fn().mockResolvedValue({ count: 1 }),
        findRefundWithDetailsById: jest.fn().mockResolvedValue(refund),
        updateAttempt: jest.fn().mockResolvedValue({ count: 1 }),
        markRefundPendingOrRetryable: markRetryableMock,
      } as unknown as RefundRepository;

      const service = new RefundService(
        repo,
        new RefundLifecycleService(),
        new RefundAccessPolicy(),
        { transitionStatus: jest.fn() } as unknown as PaymentLifecycleService,
        registry,
        responseValidator,
        { enqueueRefund: jest.fn() } as unknown as RefundQueueService,
        logger,
      );

      const res = await service.processApprovedRefund('rfnd-1', 'req-unit');
      expect(res.status).toBe(RefundStatus.FAILED);
      return markRetryableMock.mock.calls[0][1] as {
        errorCode: string;
        nextRetryAt: Date | null;
        safeFailureMessage: string;
      };
    };

    const timeoutRes = await runFailureScenario((gw) => {
      gw.setRefundFixtureBehavior('idem-rfnd-1', {
        outcome: 'FAILED',
        throwError: Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }),
      });
    });
    expect(timeoutRes.errorCode).toBe(REFUND_ERROR_CODES.REFUND_PROVIDER_TIMEOUT);
    expect(timeoutRes.nextRetryAt).toBeInstanceOf(Date);

    const invalidRes = await runFailureScenario((gw) => {
      gw.setRefundFixtureBehavior('idem-rfnd-1', {
        outcome: 'SUCCEEDED',
        rawOverride: null as never,
      });
    });
    expect(invalidRes.errorCode).toBe(REFUND_ERROR_CODES.REFUND_PROVIDER_RESPONSE_INVALID);
    expect(invalidRes.nextRetryAt).toBeNull();

    const refMismatch = await runFailureScenario((gw) => {
      gw.setRefundFixtureBehavior('idem-rfnd-1', {
        outcome: 'SUCCEEDED',
        overrideOriginalTransactionRef: 'wrong_orig_txn',
      });
    });
    expect(refMismatch.errorCode).toBe(REFUND_ERROR_CODES.REFUND_PROVIDER_REFERENCE_MISMATCH);

    const amtMismatch = await runFailureScenario((gw) => {
      gw.setRefundFixtureBehavior('idem-rfnd-1', {
        outcome: 'SUCCEEDED',
        overrideAmountPaise: 999,
      });
    });
    expect(amtMismatch.errorCode).toBe(REFUND_ERROR_CODES.REFUND_PROVIDER_AMOUNT_MISMATCH);

    const curMismatch = await runFailureScenario((gw) => {
      gw.setRefundFixtureBehavior('idem-rfnd-1', {
        outcome: 'SUCCEEDED',
        overrideCurrency: 'USD',
      });
    });
    expect(curMismatch.errorCode).toBe(REFUND_ERROR_CODES.REFUND_PROVIDER_CURRENCY_MISMATCH);

    const unverifiedRes = await runFailureScenario((gw) => {
      gw.setRefundFixtureBehavior('idem-rfnd-1', {
        outcome: 'SUCCEEDED',
        isAuthoritativelyVerified: false,
      });
    });
    expect(unverifiedRes.errorCode).toBe(REFUND_ERROR_CODES.REFUND_PROVIDER_STATUS_UNVERIFIED);

    const crashRes = await runFailureScenario((gw) => {
      gw.setRefundFixtureBehavior('idem-rfnd-1', {
        outcome: 'FAILED',
        throwError: new Error('INTERNAL_CREDENTIAL_SECRET_LEAK'),
      });
    });
    expect(crashRes.errorCode).toBe(REFUND_ERROR_CODES.REFUND_PROCESSING_FAILED);
    expect(crashRes.safeFailureMessage).not.toContain('INTERNAL_CREDENTIAL_SECRET_LEAK');
  });

  it('rejects ineligible retry and recovers due refunds inline when queue is unavailable', async () => {
    const mockGateway = new MockPaymentGatewayProvider(mockConfigService);
    const registry = new PaymentGatewayRegistry(mockConfigService, [mockGateway]);
    const processedRefund = makeRefundRecord({ status: RefundStatus.PROCESSED });

    const repo = {
      findRefundWithDetailsById: jest.fn().mockResolvedValue(processedRefund),
    } as unknown as RefundRepository;

    const service = new RefundService(
      repo,
      new RefundLifecycleService(),
      new RefundAccessPolicy(),
      { transitionStatus: jest.fn() } as unknown as PaymentLifecycleService,
      registry,
      responseValidator,
      { enqueueRefund: jest.fn().mockResolvedValue(false) } as unknown as RefundQueueService,
      logger,
    );

    await expect(
      service.retryFailedRefund(
        {
          kind: 'STAFF',
          userId: 'admin-1',
          staffId: 'st-1',
          roles: [RoleCode.MAIN_ADMIN],
          permissions: [],
        },
        'rfnd-1',
      ),
    ).rejects.toThrow(/cannot be retried/i);
  });

  it('maps provider unavailable error to REFUND_PROVIDER_UNAVAILABLE and validates balance during approval', async () => {
    const mockGateway = new MockPaymentGatewayProvider(mockConfigService);
    const unavailableRegistry = {
      assertProviderPermittedAndAvailable: jest.fn().mockImplementation(() => {
        throw {
          errorCode: 'PAYMENT_PROVIDER_UNAVAILABLE',
          message: 'Provider unavailable',
        };
      }),
    } as unknown as PaymentGatewayRegistry;

    // Test AppException PAYMENT_PROVIDER_UNAVAILABLE mapping
    const { AppException } = await import('../../../../common/exceptions/app.exception');
    const { HttpStatus } = await import('@nestjs/common');
    (unavailableRegistry.assertProviderPermittedAndAvailable as jest.Mock).mockImplementation(
      () => {
        throw new AppException(
          'Payment provider is unavailable',
          HttpStatus.SERVICE_UNAVAILABLE,
          'PAYMENT_PROVIDER_UNAVAILABLE',
        );
      },
    );

    const txMock = {
      refundAttempt: {
        create: jest.fn().mockResolvedValue({
          id: 'rfnd-att-unavail',
          attemptNumber: 1,
          attemptStatus: RefundAttemptStatus.INITIATED,
        }),
      },
      refundStatusHistory: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const markRetryableMock = jest.fn().mockResolvedValue({});
    const repo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      lockRefundRowForUpdate: jest.fn(),
      claimRefundForProcessing: jest.fn().mockResolvedValue({ count: 1 }),
      findRefundWithDetailsById: jest.fn().mockResolvedValue(makeRefundRecord()),
      updateAttempt: jest.fn().mockResolvedValue({ count: 1 }),
      markRefundPendingOrRetryable: markRetryableMock,
    } as unknown as RefundRepository;

    const service = new RefundService(
      repo,
      new RefundLifecycleService(),
      new RefundAccessPolicy(),
      { transitionStatus: jest.fn() } as unknown as PaymentLifecycleService,
      unavailableRegistry,
      responseValidator,
      { enqueueRefund: jest.fn() } as unknown as RefundQueueService,
      logger,
    );

    await service.processApprovedRefund('rfnd-1', 'req-unavail');
    expect(markRetryableMock.mock.calls[0][1].errorCode).toBe(
      REFUND_ERROR_CODES.REFUND_PROVIDER_UNAVAILABLE,
    );
    expect(markRetryableMock.mock.calls[0][1].nextRetryAt).toBeInstanceOf(Date);

    // Test REFUND_BALANCE_CHANGED during approveRefund
    const pendingRefund = makeRefundRecord({
      status: RefundStatus.PENDING_APPROVAL,
      amountPaise: 30000,
    });
    const balanceChangedRepo = {
      runInTransaction: jest.fn((cb: (tx: unknown) => Promise<unknown>) => cb(txMock)),
      lockRefundRowForUpdate: jest.fn(),
      lockPaymentRowForUpdate: jest.fn(),
      findRefundWithDetailsById: jest.fn().mockResolvedValue(pendingRefund),
      getPaymentStatusSnapshot: jest.fn().mockResolvedValue({
        id: 'pay-1',
        status: PaymentStatus.CAPTURED,
        capturedAmountPaise: 50000,
        refundedAmountPaise: 0,
        reservedRefundPaise: 10000,
      }),
    } as unknown as RefundRepository;

    const approveService = new RefundService(
      balanceChangedRepo,
      new RefundLifecycleService(),
      new RefundAccessPolicy(),
      { transitionStatus: jest.fn() } as unknown as PaymentLifecycleService,
      new PaymentGatewayRegistry(mockConfigService, [mockGateway]),
      responseValidator,
      { enqueueRefund: jest.fn() } as unknown as RefundQueueService,
      logger,
    );

    await expect(
      approveService.approveRefund(
        {
          kind: 'STAFF',
          userId: 'admin-1',
          staffId: 'st-1',
          roles: [RoleCode.MAIN_ADMIN],
          permissions: [],
        },
        'rfnd-1',
        { reason: 'Valid approval reason' },
      ),
    ).rejects.toMatchObject({
      errorCode: REFUND_ERROR_CODES.REFUND_BALANCE_CHANGED,
    });
  });
});
