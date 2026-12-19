import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import {
  GuestOtpVerificationStatus,
  OrderStatus,
  OrderType,
  PaymentAttemptStatus,
  PaymentMethod,
  PaymentProvider,
  PaymentStatus,
  PaymentStatusChangeSource,
  UserType,
} from '../src/generated/prisma/client';

describe('Task 10.1 Payment Database Foundation (PostgreSQL integration)', () => {
  let prisma: PrismaService;
  let closeModule: () => Promise<void>;

  const createdPaymentIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    closeModule = () => moduleRef.close();
    await prisma.$connect();
  });

  afterAll(async () => {
    if (createdPaymentIds.length > 0) {
      await prisma.paymentStatusHistory.deleteMany({
        where: { paymentId: { in: createdPaymentIds } },
      });
      await prisma.paymentAttempt.deleteMany({
        where: { paymentId: { in: createdPaymentIds } },
      });
      await prisma.payment.deleteMany({
        where: { id: { in: createdPaymentIds } },
      });
    }
    if (createdOrderIds.length > 0) {
      await prisma.notification.deleteMany({ where: { orderId: { in: createdOrderIds } } });
      await prisma.customerOrder.deleteMany({
        where: { id: { in: createdOrderIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.customerProfile.deleteMany({
        where: { userId: { in: createdUserIds } },
      });
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }
    await closeModule();
  });

  it('supports registered & guest payments, multiple attempts, unique attempt numbers, and rejects duplicates or invalid amounts/refunds', async () => {
    const suffix = Date.now().toString().slice(-6);

    const customerUser = await prisma.user.create({
      data: {
        mobileNumber: `+919200${suffix}1`,
        userType: UserType.CUSTOMER,
        customerProfile: {
          create: {
            fullName: '[DEV-TEST] Payment Customer',
          },
        },
      },
      include: { customerProfile: true },
    });
    createdUserIds.push(customerUser.id);
    const customerId = customerUser.customerProfile!.id;

    const registeredOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-PAY-REG-${suffix}`,
        customerId,
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        productSubtotalPaise: 125050,
        totalPayablePaise: 125050,
      },
    });
    createdOrderIds.push(registeredOrder.id);

    const guestOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-PAY-GST-${suffix}`,
        guestName: '[DEV-TEST] Guest Payer',
        guestMobileNumber: `+919200${suffix}2`,
        guestOtpVerificationStatus: GuestOtpVerificationStatus.VERIFIED,
        guestOtpVerifiedAt: new Date(),
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        productSubtotalPaise: 50000,
        totalPayablePaise: 50000,
      },
    });
    createdOrderIds.push(guestOrder.id);

    // 7. Invalid negative / zero payment amounts rejected
    await expect(
      prisma.payment.create({
        data: {
          paymentReference: `DEV-PREF-NEG-${suffix}`,
          orderId: registeredOrder.id,
          customerId,
          provider: PaymentProvider.MOCK,
          expectedAmountPaise: -100,
        },
      }),
    ).rejects.toThrow();

    // 8. Invalid negative refund amount rejected
    await expect(
      prisma.payment.create({
        data: {
          paymentReference: `DEV-PREF-NEGREF-${suffix}`,
          orderId: registeredOrder.id,
          customerId,
          provider: PaymentProvider.MOCK,
          expectedAmountPaise: 10000,
          capturedAmountPaise: 10000,
          refundedAmountPaise: -1,
        },
      }),
    ).rejects.toThrow();

    // 9. Refunded amount greater than captured amount rejected
    await expect(
      prisma.payment.create({
        data: {
          paymentReference: `DEV-PREF-OVERREF-${suffix}`,
          orderId: registeredOrder.id,
          customerId,
          provider: PaymentProvider.MOCK,
          expectedAmountPaise: 10000,
          capturedAmountPaise: 5000,
          refundedAmountPaise: 6000,
        },
      }),
    ).rejects.toThrow();

    // 1, 2, 12. Valid registered customer payment linked to existing order
    const regPayment = await prisma.payment.create({
      data: {
        paymentReference: `DEV-PREF-REG-${suffix}`,
        idempotencyKey: `dev-pay-idem-${suffix}-1`,
        orderId: registeredOrder.id,
        customerId,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.UPI,
        status: PaymentStatus.CREATED,
        expectedAmountPaise: 125050,
      },
    });
    createdPaymentIds.push(regPayment.id);

    // 6. Duplicate paymentReference rejected
    await expect(
      prisma.payment.create({
        data: {
          paymentReference: `DEV-PREF-REG-${suffix}`,
          orderId: guestOrder.id,
          provider: PaymentProvider.MOCK,
          expectedAmountPaise: 50000,
        },
      }),
    ).rejects.toThrow();

    // Duplicate inflight/confirmed payment for same order rejected
    await expect(
      prisma.payment.create({
        data: {
          paymentReference: `DEV-PREF-DUPORD-${suffix}`,
          orderId: registeredOrder.id,
          customerId,
          provider: PaymentProvider.RAZORPAY,
          expectedAmountPaise: 125050,
        },
      }),
    ).rejects.toThrow();

    // 3, 4. Multiple attempts for one payment
    await prisma.paymentAttempt.create({
      data: {
        paymentId: regPayment.id,
        attemptNumber: 1,
        provider: PaymentProvider.MOCK,
        attemptStatus: PaymentAttemptStatus.FAILED,
        requestedAmountPaise: 125050,
        failureCode: 'MOCK_DECLINED',
        safeFailureMessage: 'Payment was declined by bank.',
        completedAt: new Date(),
      },
    });

    await prisma.paymentAttempt.create({
      data: {
        paymentId: regPayment.id,
        attemptNumber: 2,
        provider: PaymentProvider.MOCK,
        providerOrderRef: `mock_ord_${suffix}_2`,
        providerPaymentRef: `mock_pay_${suffix}_2`,
        attemptStatus: PaymentAttemptStatus.CAPTURED,
        requestedAmountPaise: 125050,
        completedAt: new Date(),
      },
    });

    // 5. Duplicate attemptNumber within same payment rejected
    await expect(
      prisma.paymentAttempt.create({
        data: {
          paymentId: regPayment.id,
          attemptNumber: 2,
          provider: PaymentProvider.MOCK,
          attemptStatus: PaymentAttemptStatus.INITIATED,
          requestedAmountPaise: 125050,
        },
      }),
    ).rejects.toThrow();

    // 11. Guest checkout payment relationship (customerId null)
    const guestPayment = await prisma.payment.create({
      data: {
        paymentReference: `DEV-PREF-GST-${suffix}`,
        orderId: guestOrder.id,
        customerId: null,
        provider: PaymentProvider.CASHFREE,
        paymentMethod: PaymentMethod.CREDIT_CARD,
        status: PaymentStatus.CREATED,
        expectedAmountPaise: 50000,
      },
    });
    createdPaymentIds.push(guestPayment.id);

    expect(guestPayment.customerId).toBeNull();
    expect(guestPayment.orderId).toBe(guestOrder.id);
  });

  it('enforces payment lifecycle transitions, immutable status history, and preserves historical payment amounts', async () => {
    const suffix = (Date.now() + 4).toString().slice(-6);

    const guestOrder = await prisma.customerOrder.create({
      data: {
        orderNumber: `DEV-PAY-LIFE-${suffix}`,
        guestName: '[DEV-TEST] Lifecycle Guest',
        guestMobileNumber: `+919200${suffix}9`,
        guestOtpVerificationStatus: GuestOtpVerificationStatus.VERIFIED,
        guestOtpVerifiedAt: new Date(),
        orderType: OrderType.DAILY,
        orderStatus: OrderStatus.PENDING_PAYMENT,
        productSubtotalPaise: 75000,
        totalPayablePaise: 75000,
      },
    });
    createdOrderIds.push(guestOrder.id);

    const payment = await prisma.payment.create({
      data: {
        paymentReference: `DEV-PREF-LIFE-${suffix}`,
        orderId: guestOrder.id,
        provider: PaymentProvider.MOCK,
        paymentMethod: PaymentMethod.NET_BANKING,
        status: PaymentStatus.CREATED,
        expectedAmountPaise: 75000,
      },
    });
    createdPaymentIds.push(payment.id);

    // 10. Payment status history creation + immutability check
    const historyRow = await prisma.paymentStatusHistory.create({
      data: {
        paymentId: payment.id,
        previousStatus: null,
        newStatus: PaymentStatus.CREATED,
        changeSource: PaymentStatusChangeSource.BACKEND,
        reason: 'Payment record initialized',
        referenceIdentifier: `corr-${suffix}`,
      },
    });

    await expect(
      prisma.paymentStatusHistory.update({
        where: { id: historyRow.id },
        data: { reason: 'Mutated history' },
      }),
    ).rejects.toThrow();

    // Invalid transition CREATED -> REFUNDED must fail
    await expect(
      prisma.payment.update({
        where: { id: payment.id },
        data: { status: PaymentStatus.REFUNDED },
      }),
    ).rejects.toThrow();

    // Valid transitions: CREATED -> PENDING -> AUTHORIZED -> CAPTURED -> PARTIALLY_REFUNDED -> REFUNDED
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: PaymentStatus.PENDING },
    });

    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: PaymentStatus.AUTHORIZED },
    });

    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.CAPTURED,
        capturedAmountPaise: 75000,
        completedAt: new Date(),
      },
    });

    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.PARTIALLY_REFUNDED,
        refundedAmountPaise: 25000,
      },
    });

    const fullyRefunded = await prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.REFUNDED,
        refundedAmountPaise: 75000,
      },
    });

    // Terminal state REFUNDED cannot transition further
    await expect(
      prisma.payment.update({
        where: { id: payment.id },
        data: { status: PaymentStatus.CAPTURED },
      }),
    ).rejects.toThrow();

    // 13. Historical payment preservation even when order metadata updates
    await prisma.customerOrder.update({
      where: { id: guestOrder.id },
      data: { customerNote: 'Updated customer note after payment' },
    });

    const reloadedPayment = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(fullyRefunded.status).toBe(PaymentStatus.REFUNDED);
    expect(reloadedPayment.expectedAmountPaise).toBe(75000);
    expect(reloadedPayment.capturedAmountPaise).toBe(75000);
    expect(reloadedPayment.refundedAmountPaise).toBe(75000);
  });
});
