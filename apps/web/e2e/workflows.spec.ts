import { expect, test, type Route } from '@playwright/test';

async function respond(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

function unauthorizedResponse() {
  return {
    statusCode: 401,
    code: 'AUTHENTICATION_REQUIRED',
    message: 'Authentication required',
    details: [],
    requestId: 'playwright-test',
    timestamp: new Date().toISOString(),
  };
}

test('customer signs in with a mocked OTP and manages an address', async ({ page }) => {
  const accessToken = 'playwright-customer-token';
  const addresses: Array<Record<string, unknown>> = [];
  const profile = {
    id: 'playwright-customer-id',
    userType: 'CUSTOMER',
    mobileNumber: '+910000000001',
    email: null,
    customerProfile: {
      id: 'playwright-customer-profile-id',
      fullName: 'Demo Customer',
      preferredLanguage: 'en',
    },
  };

  await page.route('**/api/v1/auth/refresh', (route) =>
    respond(route, unauthorizedResponse(), 401),
  );
  await page.route('**/api/v1/auth/customer/send-otp', (route) =>
    respond(route, { challengeId: 'playwright-challenge', devOtp: '123456' }),
  );
  await page.route('**/api/v1/auth/customer/verify-otp', async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      challengeId: 'playwright-challenge',
      mobileNumber: '+910000000001',
      otp: '123456',
      fullName: 'Demo Customer',
    });
    await respond(route, { accessToken });
  });
  await page.route('**/api/v1/me', async (route) => {
    if (route.request().headers().authorization === `Bearer ${accessToken}`) {
      await respond(route, profile);
      return;
    }
    await respond(route, unauthorizedResponse(), 401);
  });
  await page.route('**/api/v1/me/addresses', async (route) => {
    if (route.request().headers().authorization !== `Bearer ${accessToken}`) {
      await respond(route, unauthorizedResponse(), 401);
      return;
    }
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON();
      addresses.push({
        id: 'playwright-address-id',
        ...input,
        isDefault: true,
      });
      await respond(route, addresses[0]);
      return;
    }
    await respond(route, addresses);
  });

  await page.goto('/account');
  await page.getByLabel('Mobile number').fill('+910000000001');
  await page.getByLabel('Full name').fill('Demo Customer');
  await page.getByRole('button', { name: 'Send OTP' }).click();
  await expect(page.getByText(/dev code: 123456/)).toBeVisible();
  await page.getByLabel('One-time password').fill('123456');
  await page.getByRole('button', { name: 'Verify & Sign In' }).click();

  await expect(page.getByText('Demo Customer')).toBeVisible();
  await page.getByLabel('Recipient name').fill('Demo Customer');
  await page.getByLabel('Recipient phone').fill('+910000000001');
  await page.getByLabel('Address line 1').fill('1 Test Street');
  await page.getByLabel('City').fill('Test City');
  await page.getByLabel('State').fill('Test State');
  await page.getByLabel('PIN code').fill('000001');
  await page.getByRole('button', { name: 'Save Address' }).click();

  await expect(page.getByText('Address saved.')).toBeVisible();
  await expect(page.getByText(/1 Test Street, Test City/)).toBeVisible();
});

test('customer applies a coupon and checks out using server-calculated totals', async ({ page }) => {
  const line = {
    lineKey: 'playwright-line',
    productId: 'playwright-product',
    productVariantId: 'playwright-variant',
    sku: 'DEMO-TEST',
    productName: 'Demo Pantry Product',
    variantName: 'Test Pack',
    quantity: 1,
    originalUnitPricePaise: 10000,
    lineSubtotalPaise: 10000,
    itemDiscountPaise: 0,
    orderLevelDiscountAllocationPaise: 0,
    totalDiscountPaise: 0,
    discountedUnitPricePaise: 10000,
    finalLineTotalPaise: 10000,
    promotionDescriptionSnapshot: null,
    isPromotionalFreeItem: false,
  };
  const cart = (hasItem: boolean, couponApplied = false) => ({
    cartId: 'playwright-cart',
    orderChannel: 'B2C',
    eligiblePromotions: [],
    appliedPromotions: [],
    rejectedPromotions: [],
    lines: hasItem
      ? [
          {
            ...line,
            orderLevelDiscountAllocationPaise: couponApplied ? 1000 : 0,
            totalDiscountPaise: couponApplied ? 1000 : 0,
            finalLineTotalPaise: couponApplied ? 9000 : 10000,
          },
        ]
      : [],
    originalSubtotalPaise: hasItem ? 10000 : 0,
    itemDiscountPaise: 0,
    orderDiscountPaise: couponApplied ? 1000 : 0,
    totalDiscountPaise: couponApplied ? 1000 : 0,
    discountedSubtotalPaise: hasItem ? (couponApplied ? 9000 : 10000) : 0,
    deliveryFeePaise: 0,
    estimatedPayablePaise: hasItem ? (couponApplied ? 9000 : 10000) : 0,
    totalSavingsPaise: couponApplied ? 1000 : 0,
    appliedCouponCode: couponApplied ? 'DEMO10' : null,
    appliedCouponId: couponApplied ? 'playwright-coupon' : null,
  });

  await page.route('**/api/v1/cart', (route) => respond(route, cart(false)));
  await page.route('**/api/v1/cart/items', (route) => respond(route, cart(true)));
  await page.route('**/api/v1/cart/coupon/apply', (route) => respond(route, cart(true, true)));
  await page.route('**/api/v1/cart/checkout', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ expectedPayableTotalPaise: 9000 });
    await respond(route, {
      orderId: 'playwright-order',
      orderNumber: 'DEMO-ORDER-001',
      totalPayablePaise: 9000,
      promotionSavingsPaise: 1000,
    });
  });

  await page.goto('/cart');
  await page.getByLabel('Product variant ID').fill('playwright-variant');
  await page.getByLabel('Quantity to add').fill('1');
  await page.getByRole('button', { name: 'Add Item' }).click();
  await expect(page.getByText('Demo Pantry Product (Test Pack)')).toBeVisible();
  await page.getByLabel('Coupon code').fill('demo10');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByText('Coupon applied:')).toBeVisible();
  await page.getByRole('button', { name: 'Proceed to Checkout' }).click();
  await expect(page.getByText(/Order DEMO-ORDER-001 created cleanly/)).toBeVisible();
});

test('checkout validates the summary before placing a mock-payment order', async ({ page }) => {
  await page.route('**/api/v1/me/addresses', (route) =>
    respond(route, [
      {
        id: 'playwright-address',
        addressName: 'Demo Home',
        city: 'Test City',
        pinCode: '000001',
        isDefault: true,
      },
    ]),
  );
  await page.route('**/api/v1/checkout/validate', (route) =>
    respond(route, {
      valid: true,
      productSubtotalPaise: 10000,
      discountAmountPaise: 0,
      deliveryFeePaise: 500,
      totalPayablePaise: 10500,
      itemCount: 1,
    }),
  );
  await page.route('**/api/v1/checkout', async (route) => {
    const request = route.request().postDataJSON();
    expect(request).toMatchObject({
      fulfilmentType: 'HOME_DELIVERY',
      shippingAddressId: 'playwright-address',
      initiatePayment: true,
    });
    await respond(route, {
      order: { id: 'playwright-order-id', orderNumber: 'DEMO-ORDER-002' },
    });
  });

  await page.goto('/checkout');
  await page.getByRole('button', { name: 'Validate Summary' }).click();
  await expect(page.getByText('Total Payable')).toBeVisible();
  await expect(page.getByText('₹105.00')).toBeVisible();
  await page.getByRole('button', { name: 'Place Order' }).click();
  await expect(page.getByRole('heading', { name: 'Order Placed' })).toBeVisible();
  await expect(page.getByText('DEMO-ORDER-002')).toBeVisible();
});

test('admin signs in and loads the permission-scoped dashboard', async ({ page }) => {
  const accessToken = 'playwright-admin-token';
  await page.route('**/api/v1/auth/refresh', (route) =>
    respond(route, unauthorizedResponse(), 401),
  );
  await page.route('**/api/v1/auth/staff/login', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      employeeRef: 'DEMO-ADMIN',
      password: 'local-test-password',
    });
    await respond(route, { accessToken });
  });
  await page.route('**/api/v1/admin/overview/summary', async (route) => {
    if (route.request().headers().authorization !== `Bearer ${accessToken}`) {
      await respond(route, unauthorizedResponse(), 401);
      return;
    }
    await respond(route, {
      generatedAt: new Date().toISOString(),
      roles: ['MAIN_ADMIN'],
      permissions: ['admin.overview.read'],
      metrics: {
        orders: { totalOrders: 2, pendingOrders: 1, confirmedSalesPaise: 10000 },
        payments: { pendingPayments: 0 },
        refunds: { pendingRefundApprovals: 0 },
        inventory: { openInventoryAlerts: 1 },
        business: { pendingBusinessApplications: 0 },
        support: { openSupportTickets: 0 },
        reviews: { pendingReviews: 0 },
        promotions: { activeCampaigns: 0 },
      },
    });
  });

  await page.goto('/admin');
  await page.getByLabel('Employee reference').fill('DEMO-ADMIN');
  await page.getByLabel('Password').fill('local-test-password');
  await page.getByRole('button', { name: 'Sign In' }).click();

  await expect(page.getByRole('heading', { name: 'Operations Overview' })).toBeVisible();
  await expect(page.getByText('Pending B2B Applications')).toBeVisible();
});

test('business applicant submits a local demo application', async ({ page }) => {
  await page.route('**/api/v1/business/applications', async (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toMatchObject({
      businessName: 'Demo Wholesale Store',
      businessType: 'DISTRIBUTOR',
      city: 'Test City',
      pinCode: '000001',
      contactPersonName: 'Demo Contact',
      contactPhone: '+910000000002',
      businessEmail: 'demo@example.test',
    });
    await respond(route, { verificationStatus: 'PENDING' });
  });

  await page.goto('/business/register');
  await page.getByLabel('Legal Business Name *').fill('Demo Wholesale Store');
  await page.getByLabel('Registered Business Address *').fill('2 Test Street');
  await page.getByLabel('City *').fill('Test City');
  await page.getByLabel('PIN Code *').fill('000001');
  await page.getByLabel('Contact Person *').fill('Demo Contact');
  await page.getByLabel('Phone Number *').fill('+910000000002');
  await page.getByLabel('Business Email *').fill('demo@example.test');
  await page.getByRole('button', { name: 'Save & Continue' }).click();

  await expect(page.getByText(/Application saved \(PENDING\)/)).toBeVisible();
  await expect(page).toHaveURL(/\/business\/documents$/);
});
