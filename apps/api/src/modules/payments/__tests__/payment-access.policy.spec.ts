import { GuestOtpVerificationStatus, RoleCode } from '../../../generated/prisma/client';
import { PaymentAccessPolicy } from '../payment-access.policy';

describe('PaymentAccessPolicy', () => {
  const policy = new PaymentAccessPolicy();

  const customerOrder = {
    id: 'order-1',
    customerId: 'cust-1',
    guestOtpVerificationStatus: GuestOtpVerificationStatus.NOT_REQUIRED,
    guestOtpVerificationRef: null,
  };

  const guestOrder = {
    id: 'order-guest-1',
    customerId: null,
    guestOtpVerificationStatus: GuestOtpVerificationStatus.VERIFIED,
    guestOtpVerificationRef: 'otp-ref-123',
  };

  it('allows customer to access their own order and payment', () => {
    const actor = { kind: 'CUSTOMER' as const, userId: 'user-1', customerId: 'cust-1' };
    expect(() => policy.assertCanInitiateForOrder(actor, customerOrder)).not.toThrow();
    expect(() =>
      policy.assertCanReadPaymentStatus(actor, {
        id: 'pay-1',
        orderId: 'order-1',
        customerId: 'cust-1',
        order: customerOrder,
      }),
    ).not.toThrow();
  });

  it('denies customer from accessing another customer payment', () => {
    const actor = { kind: 'CUSTOMER' as const, userId: 'user-2', customerId: 'cust-2' };
    expect(() =>
      policy.assertCanReadPaymentStatus(actor, {
        id: 'pay-1',
        orderId: 'order-1',
        customerId: 'cust-1',
        order: customerOrder,
      }),
    ).toThrow(/permission/i);
  });

  it('allows verified guest to access only their matching verified order payment', () => {
    const validGuest = {
      kind: 'GUEST' as const,
      orderId: 'order-guest-1',
      guestMobileNumber: '+919999999999',
      otpVerificationRef: 'otp-ref-123',
    };
    expect(() => policy.assertCanInitiateForOrder(validGuest, guestOrder)).not.toThrow();

    const wrongGuest = {
      kind: 'GUEST' as const,
      orderId: 'order-guest-1',
      guestMobileNumber: '+919999999999',
      otpVerificationRef: 'wrong-ref',
    };
    expect(() => policy.assertCanInitiateForOrder(wrongGuest, guestOrder)).toThrow();
  });

  it('denies ordinary staff without financial privilege and allows MAIN_ADMIN', () => {
    const supportStaff = {
      kind: 'STAFF' as const,
      userId: 'staff-1',
      staffId: 'sp-1',
      roles: [RoleCode.CUSTOMER_SUPPORT, RoleCode.OPERATIONS_MANAGER],
      permissions: ['orders.read'],
    };
    expect(() => policy.assertPrivilegedFinancialAccess(supportStaff)).toThrow(/financial/i);

    const mainAdmin = {
      kind: 'STAFF' as const,
      userId: 'admin-1',
      staffId: 'sp-admin',
      roles: [RoleCode.MAIN_ADMIN],
      permissions: [],
    };
    expect(() => policy.assertPrivilegedFinancialAccess(mainAdmin)).not.toThrow();
  });
});
