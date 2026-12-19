import { buildApiUrl } from './api-url';
import { getStoredToken, setStoredToken } from './business-api';

export interface PromotionErrorDetail {
  field: string;
  code: string;
  message: string;
}

export interface PromotionErrorEnvelope {
  statusCode: number;
  code: string;
  message: string;
  details: PromotionErrorDetail[];
  requestId: string;
  timestamp: string;
}

export class PromotionApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: PromotionErrorDetail[];

  constructor(envelope: PromotionErrorEnvelope) {
    super(envelope.message);
    this.statusCode = envelope.statusCode;
    this.code = envelope.code;
    this.details = envelope.details ?? [];
  }
}

export interface ActiveOfferCampaign {
  campaignId: string;
  campaignCode: string;
  name: string;
  customerDescription: string;
  campaignType: string;
  customerEligibility: string;
  isAutomatic: boolean;
  startsAt: string;
  endsAt: string;
  coupons: Array<{
    couponId: string;
    code: string;
    description: string | null;
    couponType: string;
    discountValueType: string;
    discountBps: number | null;
    discountAmountPaise: number | null;
    minOrderValuePaise: number | null;
    maxDiscountAmountPaise: number | null;
    endsAt: string;
  }>;
}

export interface CartPromotionLine {
  lineKey: string;
  productId: string;
  productVariantId: string;
  sku: string;
  productName: string;
  variantName: string;
  quantity: number;
  originalUnitPricePaise: number;
  lineSubtotalPaise: number;
  itemDiscountPaise: number;
  orderLevelDiscountAllocationPaise: number;
  totalDiscountPaise: number;
  discountedUnitPricePaise: number;
  finalLineTotalPaise: number;
  promotionDescriptionSnapshot: string | null;
  isPromotionalFreeItem: boolean;
}

export interface CartPromotionState {
  cartId: string;
  orderChannel: string;
  eligiblePromotions: Array<{
    campaignId: string;
    name: string;
    description: string;
    campaignType: string;
  }>;
  appliedPromotions: Array<{
    campaignId: string;
    ruleId: string | null;
    couponId: string | null;
    couponCode: string | null;
    promotionType: string;
    name: string;
    description: string;
    discountAmountPaise: number;
  }>;
  rejectedPromotions: Array<{
    campaignId: string;
    couponCode: string | null;
    reasonCode: string;
    reasonMessage: string;
  }>;
  lines: CartPromotionLine[];
  originalSubtotalPaise: number;
  itemDiscountPaise: number;
  orderDiscountPaise: number;
  totalDiscountPaise: number;
  discountedSubtotalPaise: number;
  deliveryFeePaise: number;
  estimatedPayablePaise: number;
  totalSavingsPaise: number;
  appliedCouponCode: string | null;
  appliedCouponId: string | null;
}

export interface AdminPromotionCampaignRecord {
  id: string;
  campaignCode: string;
  name: string;
  customerDescription: string;
  campaignType: string;
  status: string;
  approvalStatus: string;
  customerEligibility: string;
  stackingPolicy: string;
  allowWholesaleStacking: boolean;
  isAutomatic: boolean;
  startsAt: string;
  endsAt: string;
  globalUsageLimit: number | null;
  perCustomerUsageLimit: number | null;
}

export interface AdminCouponRecord {
  id: string;
  code: string;
  description: string | null;
  campaignId: string;
  couponType: string;
  discountValueType: string;
  discountBps: number | null;
  discountAmountPaise: number | null;
  minOrderValuePaise: number | null;
  maxDiscountAmountPaise: number | null;
  globalUsageLimit: number | null;
  perCustomerUsageLimit: number | null;
  status: string;
  approvalStatus: string;
  isActive: boolean;
  startsAt: string;
  endsAt: string;
  campaign?: { id: string; name: string; status: string };
}

export interface PromotionAnalyticsSummary {
  completedRedemptionCount: number;
  reservedCount: number;
  releasedCount: number;
  expiredCount: number;
  totalDiscountGrantedPaise: number;
  successfulOrderCount: number;
  b2cOrderCount: number;
  b2bOrderCount: number;
  firstOrderOfferUsageCount: number;
  averageOrderValuePaise: number;
}

export { getStoredToken, setStoredToken };

async function promoRequest<T>(
  path: string,
  options: { method?: string; scope: 'customer' | 'admin' | 'public'; body?: unknown },
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.scope !== 'public') {
    const token = getStoredToken(options.scope);
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(buildApiUrl(path), {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const fallback: PromotionErrorEnvelope = {
      statusCode: res.status,
      code: 'PROMOTION_SERVICE_UNAVAILABLE',
      message: `Request failed with status ${res.status}`,
      details: [],
      requestId: 'client',
      timestamp: new Date().toISOString(),
    };
    const parsed = (await res.json().catch(() => null)) as Partial<PromotionErrorEnvelope> | null;
    throw new PromotionApiError({
      statusCode: parsed?.statusCode ?? res.status,
      code: parsed?.code ?? fallback.code,
      message: parsed?.message ?? fallback.message,
      details: Array.isArray(parsed?.details) ? parsed.details : [],
      requestId: parsed?.requestId ?? fallback.requestId,
      timestamp: parsed?.timestamp ?? fallback.timestamp,
    });
  }

  return (await res.json()) as T;
}

export const promotionApi = {
  listActiveOffers: () =>
    promoRequest<{ channel: string; items: ActiveOfferCampaign[] }>('/promotions/active', {
      scope: 'public',
    }),
  getB2cCart: () => promoRequest<CartPromotionState>('/cart', { scope: 'customer' }),
  addB2cCartItem: (productVariantId: string, quantity: number) =>
    promoRequest<CartPromotionState>('/cart/items', {
      method: 'POST',
      scope: 'customer',
      body: { productVariantId, quantity },
    }),
  removeB2cCartItem: (itemId: string) =>
    promoRequest<CartPromotionState>(`/cart/items/${itemId}`, {
      method: 'DELETE',
      scope: 'customer',
    }),
  validateCoupon: (code: string, cartId?: string) =>
    promoRequest<CartPromotionState & { valid: boolean }>('/promotions/validate', {
      method: 'POST',
      scope: 'customer',
      body: { code, ...(cartId ? { cartId } : {}) },
    }),
  applyCoupon: (code: string, options?: { cartId?: string; orderChannel?: 'B2C' | 'B2B' }) =>
    promoRequest<CartPromotionState>('/cart/coupon/apply', {
      method: 'POST',
      scope: 'customer',
      body: { code, ...options },
    }),
  removeCoupon: (options?: { cartId?: string; orderChannel?: 'B2C' | 'B2B' }) => {
    const qs = new URLSearchParams();
    if (options?.orderChannel) qs.set('orderChannel', options.orderChannel);
    if (options?.cartId) qs.set('cartId', options.cartId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return promoRequest<CartPromotionState>(`/cart/coupon${suffix}`, {
      method: 'DELETE',
      scope: 'customer',
    });
  },
  checkoutB2cCart: (payload: { expectedPayableTotalPaise?: number; customerNote?: string }) =>
    promoRequest<{
      orderId: string;
      orderNumber: string;
      totalPayablePaise: number;
      promotionSavingsPaise: number;
    }>('/cart/checkout', {
      method: 'POST',
      scope: 'customer',
      body: payload,
    }),

  // Admin APIs
  listCampaigns: (status?: string) =>
    promoRequest<{ items: AdminPromotionCampaignRecord[]; total: number }>(
      `/admin/promotions/campaigns${status ? `?status=${encodeURIComponent(status)}` : ''}`,
      { scope: 'admin' },
    ),
  createCampaign: (payload: Record<string, unknown>) =>
    promoRequest<AdminPromotionCampaignRecord>('/admin/promotions/campaigns', {
      method: 'POST',
      scope: 'admin',
      body: payload,
    }),
  submitCampaign: (campaignId: string) =>
    promoRequest<AdminPromotionCampaignRecord>(`/admin/promotions/campaigns/${campaignId}/submit`, {
      method: 'POST',
      scope: 'admin',
    }),
  approveCampaign: (campaignId: string, reason?: string) =>
    promoRequest<AdminPromotionCampaignRecord>(
      `/admin/promotions/campaigns/${campaignId}/approve`,
      { method: 'POST', scope: 'admin', body: { reason } },
    ),
  rejectCampaign: (campaignId: string, reason: string) =>
    promoRequest<AdminPromotionCampaignRecord>(`/admin/promotions/campaigns/${campaignId}/reject`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  pauseCampaign: (campaignId: string, reason: string) =>
    promoRequest<AdminPromotionCampaignRecord>(`/admin/promotions/campaigns/${campaignId}/pause`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  cancelCampaign: (campaignId: string, reason: string) =>
    promoRequest<AdminPromotionCampaignRecord>(`/admin/promotions/campaigns/${campaignId}/cancel`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  listCoupons: () =>
    promoRequest<{ items: AdminCouponRecord[]; total: number }>('/admin/promotions/coupons', {
      scope: 'admin',
    }),
  createCoupon: (payload: Record<string, unknown>) =>
    promoRequest<AdminCouponRecord>('/admin/promotions/coupons', {
      method: 'POST',
      scope: 'admin',
      body: payload,
    }),
  approveCoupon: (couponId: string, reason?: string) =>
    promoRequest<AdminCouponRecord>(`/admin/promotions/coupons/${couponId}/approve`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  pauseCoupon: (couponId: string, reason: string) =>
    promoRequest<AdminCouponRecord>(`/admin/promotions/coupons/${couponId}/pause`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  revokeCoupon: (couponId: string, reason: string) =>
    promoRequest<AdminCouponRecord>(`/admin/promotions/coupons/${couponId}/revoke`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  getAnalytics: () =>
    promoRequest<PromotionAnalyticsSummary>('/admin/promotions/analytics', { scope: 'admin' }),
};
