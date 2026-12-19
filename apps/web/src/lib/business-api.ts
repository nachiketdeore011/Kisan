export interface ApiErrorDetail {
  field: string;
  code: string;
  message: string;
}

export interface ApiErrorEnvelope {
  statusCode: number;
  code: string;
  message: string;
  details: ApiErrorDetail[];
  requestId: string;
  timestamp: string;
}

export class BusinessApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: ApiErrorDetail[];
  readonly requestId?: string;

  constructor(envelope: ApiErrorEnvelope) {
    super(envelope.message);
    this.statusCode = envelope.statusCode;
    this.code = envelope.code;
    this.details = envelope.details ?? [];
    this.requestId = envelope.requestId;
  }
}

export interface BusinessProfileRecord {
  id: string;
  customerId: string;
  businessName: string;
  displayName?: string | null;
  businessType: string;
  businessCategoryCode?: string | null;
  businessAddressLine1: string;
  businessAddressLine2?: string | null;
  city: string;
  state: string;
  stateCode: string;
  pinCode: string;
  country: string;
  billingAddressLine1?: string | null;
  billingAddressLine2?: string | null;
  billingCity?: string | null;
  billingState?: string | null;
  billingPinCode?: string | null;
  contactPersonName: string;
  contactPhone: string;
  contactPhoneVerified: boolean;
  businessEmail: string;
  gstin?: string | null;
  gstinVerified: boolean;
  gstRegistrationType?: string | null;
  accountStatus: string;
  verificationStatus: string;
  rejectionReason?: string | null;
  additionalInfoRequestReason?: string | null;
  suspensionReason?: string | null;
  minOrderValuePaise?: number | null;
  maxOrderQuantity?: number | null;
  allowRetailPriceFallback: boolean;
  allowedCategoryIds: string[];
  restrictedCategoryIds: string[];
  allowedPostalCodes: string[];
  submittedAt?: string | null;
  verifiedAt?: string | null;
  approvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessDocumentRecord {
  id: string;
  businessProfileId: string;
  documentType: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Checksum?: string | null;
  reviewStatus: string;
  rejectionReason?: string | null;
  replacesDocumentId?: string | null;
  expiryDate?: string | null;
  uploadedAt: string;
  reviewedAt?: string | null;
}

export interface BusinessMembershipRecord {
  id: string;
  businessProfileId: string;
  userId: string;
  membershipRole: string;
  membershipStatus: string;
  grantedPermissions: string[];
  createdAt: string;
  revokedAt?: string | null;
}

export interface BusinessApplicationSummary {
  applicationId: string;
  profile: BusinessProfileRecord;
  requiredDocumentTypes: string[];
  documents: BusinessDocumentRecord[];
  statusHistory: Array<{
    id: string;
    previousStatus?: string | null;
    newStatus: string;
    actorType: string;
    reason?: string | null;
    recordedAt: string;
  }>;
}

export interface WholesaleQuantityBreak {
  ruleId: string;
  minQuantity: number;
  maxQuantity: number | null;
  unitPricePaise: number;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  approvalStatus: string;
}

export interface WholesaleVariantItem {
  variantId: string;
  sku: string;
  variantName: string;
  packageQuantity: number;
  packageUnit: string;
  currency: string;
  minOrderQuantity: number;
  maxOrderQuantity: number | null;
  availableStock: number;
  inStock: boolean;
  retailFallbackUnitPricePaise: number | null;
  quantityBreaks: WholesaleQuantityBreak[];
}

export interface WholesaleProductItem {
  productId: string;
  name: string;
  slug: string;
  description?: string | null;
  category: { id: string; name: string; slug: string };
  variants: WholesaleVariantItem[];
}

export interface BusinessCartLineItem {
  cartItemId: string;
  productId: string;
  productName: string;
  productVariantId: string;
  sku: string;
  variantName: string;
  quantity: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  currency: string;
  pricingSource: string;
  pricingRuleId: string | null;
  availableStock: number;
  minOrderQuantity: number;
  maxOrderQuantity: number | null;
}

export interface BusinessCartState {
  cartId: string | null;
  businessProfileId: string;
  orderChannel: string;
  items: BusinessCartLineItem[];
  subtotalPaise: number;
  minOrderValuePaise: number;
  meetsMinimumOrderValue: boolean;
}

export interface BusinessOrderSummary {
  orderId: string;
  orderNumber: string;
  orderChannel: string;
  orderStatus: string;
  currency: string;
  productSubtotalPaise: number;
  totalPayablePaise: number;
  createdAt: string;
  confirmedAt?: string | null;
}

export interface BusinessOrderDetail extends BusinessOrderSummary {
  businessProfileId: string;
  businessOrderSnapshot: Record<string, unknown> | null;
  items: Array<{
    id: string;
    productVariantId: string | null;
    skuSnapshot: string;
    productNameSnapshot: string;
    variantNameSnapshot: string;
    packageSizeSnapshot: string;
    unitSellingPricePaise: number;
    quantity: number;
    lineSubtotalPaise: number;
    finalLineTotalPaise: number;
    pricingSource: string;
  }>;
  addressSnapshot: {
    recipientName: string;
    mobileNumber: string;
    addressLine1: string;
    addressLine2?: string | null;
    city: string;
    state: string;
    pinCode: string;
  } | null;
  payments: Array<{
    id: string;
    paymentReference: string;
    status: string;
    paymentMethod: string;
    expectedAmountPaise: number;
    capturedAmountPaise: number | null;
    completedAt?: string | null;
  }>;
  fulfilment: Record<string, unknown> | null;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    invoiceType: string;
    status: string;
    buyerGstin?: string | null;
    buyerGstinVerified?: boolean;
    grandTotalPaise: number;
    issuedAt?: string | null;
  }>;
  creditNotes: Array<{
    id: string;
    creditNoteNumber: string;
    creditNoteType: string;
    status: string;
    totalCreditNoteAmountPaise: number;
    issuedAt?: string | null;
  }>;
}

const TOKEN_STORAGE_KEYS = {
  customer: 'kisan_b2b_customer_token',
  admin: 'kisan_b2b_admin_token',
} as const;

export function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'http://localhost:4000/api/v1';
}

export function getStoredToken(scope: 'customer' | 'admin'): string {
  if (typeof window === 'undefined') {
    return '';
  }
  return window.sessionStorage.getItem(TOKEN_STORAGE_KEYS[scope]) ?? '';
}

export function setStoredToken(scope: 'customer' | 'admin', token: string): void {
  if (typeof window === 'undefined') {
    return;
  }
  const trimmed = token.trim();
  if (!trimmed) {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEYS[scope]);
  } else {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEYS[scope], trimmed);
  }
}

export function formatPaise(paise: number, currency = 'INR'): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

async function requestJson<T>(
  path: string,
  options: {
    method?: string;
    scope: 'customer' | 'admin';
    body?: unknown;
    formData?: FormData;
  },
): Promise<T> {
  const token = getStoredToken(options.scope);
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (!options.formData && options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.formData
      ? options.formData
      : options.body !== undefined
        ? JSON.stringify(options.body)
        : undefined,
  });

  if (!res.ok) {
    let envelope: ApiErrorEnvelope = {
      statusCode: res.status,
      code: 'BUSINESS_SERVICE_UNAVAILABLE',
      message: `Request failed with status ${res.status}`,
      details: [],
      requestId: 'client',
      timestamp: new Date().toISOString(),
    };
    try {
      const parsed = (await res.json()) as Partial<ApiErrorEnvelope>;
      envelope = {
        statusCode: parsed.statusCode ?? res.status,
        code: parsed.code ?? envelope.code,
        message: parsed.message ?? envelope.message,
        details: Array.isArray(parsed.details) ? parsed.details : [],
        requestId: parsed.requestId ?? envelope.requestId,
        timestamp: parsed.timestamp ?? envelope.timestamp,
      };
    } catch {
      // keep fallback envelope
    }
    throw new BusinessApiError(envelope);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

async function downloadBlob(
  path: string,
  scope: 'customer' | 'admin',
  filename: string,
): Promise<void> {
  const token = getStoredToken(scope);
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const res = await fetch(`${getApiBaseUrl()}${path}`, { headers });
  if (!res.ok) {
    const parsed = (await res.json().catch(() => null)) as ApiErrorEnvelope | null;
    throw new BusinessApiError(
      parsed ?? {
        statusCode: res.status,
        code: 'BUSINESS_SERVICE_UNAVAILABLE',
        message: `Download failed (${res.status})`,
        details: [],
        requestId: 'client',
        timestamp: new Date().toISOString(),
      },
    );
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const businessApi = {
  // Customer Onboarding & Account
  createOrUpdateApplication: (payload: Record<string, unknown>) =>
    requestJson<BusinessProfileRecord>('/business/applications', {
      method: 'POST',
      scope: 'customer',
      body: payload,
    }),
  submitApplication: () =>
    requestJson<BusinessProfileRecord>('/business/application/submit', {
      method: 'POST',
      scope: 'customer',
    }),
  getOwnApplication: () =>
    requestJson<BusinessApplicationSummary>('/business/application', { scope: 'customer' }),
  getOwnProfile: () =>
    requestJson<BusinessProfileRecord>('/business/profile', { scope: 'customer' }),
  updateOwnProfile: (payload: Record<string, unknown>) =>
    requestJson<BusinessProfileRecord>('/business/profile', {
      method: 'PATCH',
      scope: 'customer',
      body: payload,
    }),
  listMemberships: () =>
    requestJson<BusinessMembershipRecord[]>('/business/memberships', { scope: 'customer' }),
  addMembership: (payload: {
    userId: string;
    membershipRole?: string;
    grantedPermissions?: string[];
  }) =>
    requestJson<BusinessMembershipRecord>('/business/memberships', {
      method: 'POST',
      scope: 'customer',
      body: payload,
    }),
  revokeMembership: (membershipId: string) =>
    requestJson<BusinessMembershipRecord>(`/business/memberships/${membershipId}`, {
      method: 'DELETE',
      scope: 'customer',
    }),

  // Customer Documents
  listDocuments: () =>
    requestJson<BusinessDocumentRecord[]>('/business/documents', { scope: 'customer' }),
  uploadDocument: (formData: FormData) =>
    requestJson<BusinessDocumentRecord>('/business/documents', {
      method: 'POST',
      scope: 'customer',
      formData,
    }),
  downloadOwnDocument: (docId: string, filename: string) =>
    downloadBlob(`/business/documents/${docId}/download`, 'customer', filename),

  // Customer Catalogue, Quote, Cart, Checkout
  getCatalogueCategories: () =>
    requestJson<{
      businessProfileId: string;
      categories: Array<{
        categoryId: string;
        name: string;
        slug: string;
        description?: string | null;
      }>;
    }>('/business/catalogue/categories', { scope: 'customer' }),
  getWholesaleCatalogue: (categoryId?: string) =>
    requestJson<{
      businessProfileId: string;
      assignedTier: { tierId: string; tierCode: string; tierName: string } | null;
      items: WholesaleProductItem[];
    }>(`/business/catalogue${categoryId ? `?categoryId=${encodeURIComponent(categoryId)}` : ''}`, {
      scope: 'customer',
    }),
  getWholesaleProduct: (productId: string) =>
    requestJson<WholesaleProductItem & { businessProfileId: string }>(
      `/business/products/${productId}`,
      { scope: 'customer' },
    ),
  quotePricing: (items: Array<{ variantId: string; quantity: number }>) =>
    requestJson<{
      businessProfileId: string;
      assignedTierCode: string | null;
      subtotalPaise: number;
      minOrderValuePaise: number;
      meetsMinimumOrderValue: boolean;
      quotedAt: string;
      quoteExpiresAt: string;
      items: Array<{
        variantId: string;
        sku: string;
        productName: string;
        variantName: string;
        quantity: number;
        unitPricePaise: number;
        lineTotalPaise: number;
      }>;
    }>('/business/pricing/quote', {
      method: 'POST',
      scope: 'customer',
      body: { items },
    }),
  getCart: () => requestJson<BusinessCartState>('/business/cart', { scope: 'customer' }),
  addCartItem: (productVariantId: string, quantity: number) =>
    requestJson<BusinessCartState>('/business/cart/items', {
      method: 'POST',
      scope: 'customer',
      body: { productVariantId, quantity },
    }),
  updateCartItem: (itemId: string, quantity: number) =>
    requestJson<BusinessCartState>(`/business/cart/items/${itemId}`, {
      method: 'PATCH',
      scope: 'customer',
      body: { quantity },
    }),
  removeCartItem: (itemId: string) =>
    requestJson<BusinessCartState>(`/business/cart/items/${itemId}`, {
      method: 'DELETE',
      scope: 'customer',
    }),
  validateCheckout: (payload: Record<string, unknown>) =>
    requestJson<{
      valid: boolean;
      subtotalPaise: number;
      totalPayablePaise: number;
      minOrderValuePaise: number;
      requiresAdvancePayment: boolean;
    }>('/business/checkout/validate', {
      method: 'POST',
      scope: 'customer',
      body: payload,
    }),
  checkoutOrder: (payload: Record<string, unknown>) =>
    requestJson<BusinessOrderDetail & { created: boolean; requiresAdvancePayment: boolean }>(
      '/business/checkout',
      {
        method: 'POST',
        scope: 'customer',
        body: payload,
      },
    ),

  // Customer Orders & Financial Docs
  listOrders: (page = 1, limit = 20) =>
    requestJson<{ items: BusinessOrderSummary[]; total: number; page: number; limit: number }>(
      `/business/orders?page=${page}&limit=${limit}`,
      { scope: 'customer' },
    ),
  getOrderDetails: (orderId: string) =>
    requestJson<BusinessOrderDetail>(`/business/orders/${orderId}`, { scope: 'customer' }),
  downloadOrderInvoicePdf: (orderId: string) =>
    downloadBlob(
      `/business/orders/${orderId}/invoice/download`,
      'customer',
      `invoice-${orderId}.pdf`,
    ),
  getOrderRefunds: (orderId: string) =>
    requestJson<{ orderId: string; refunds: Array<Record<string, unknown>> }>(
      `/business/orders/${orderId}/refunds`,
      { scope: 'customer' },
    ),
  getOrderCreditNotes: (orderId: string) =>
    requestJson<{ orderId: string; creditNotes: Array<Record<string, unknown>> }>(
      `/business/orders/${orderId}/credit-notes`,
      { scope: 'customer' },
    ),
  reorderOrder: (orderId: string) =>
    requestJson<{ sourceOrderNumber: string; cart: BusinessCartState }>(
      `/business/orders/${orderId}/reorder`,
      { method: 'POST', scope: 'customer' },
    ),

  // Admin Business Applications, Documents, Pricing & Accounts
  listAdminApplications: (status?: string) =>
    requestJson<{
      items: BusinessProfileRecord[];
      total: number;
      page: number;
      limit: number;
    }>(`/admin/business/applications${status ? `?status=${encodeURIComponent(status)}` : ''}`, {
      scope: 'admin',
    }),
  getAdminApplication: (applicationId: string) =>
    requestJson<BusinessProfileRecord & { documents: BusinessDocumentRecord[] }>(
      `/admin/business/applications/${applicationId}`,
      { scope: 'admin' },
    ),
  reviewApplication: (
    applicationId: string,
    payload: {
      decision: 'APPROVED' | 'REJECTED' | 'ADDITIONAL_INFORMATION_REQUIRED' | 'UNDER_REVIEW';
      reason?: string;
      gstinVerified?: boolean;
      gstRegistrationType?: string;
      contactPhoneVerified?: boolean;
      adminNotes?: string;
    },
  ) =>
    requestJson<BusinessProfileRecord>(`/admin/business/applications/${applicationId}/review`, {
      method: 'POST',
      scope: 'admin',
      body: payload,
    }),
  reviewDocument: (
    documentId: string,
    payload: { decision: 'APPROVED' | 'VERIFIED' | 'REJECTED'; reason?: string },
  ) =>
    requestJson<BusinessDocumentRecord>(`/admin/business/documents/${documentId}/review`, {
      method: 'POST',
      scope: 'admin',
      body: payload,
    }),
  downloadAdminDocument: (docId: string, filename: string) =>
    downloadBlob(`/admin/business/documents/${docId}/download`, 'admin', filename),
  suspendBusiness: (businessId: string, reason: string) =>
    requestJson<BusinessProfileRecord>(`/admin/business/${businessId}/suspend`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  reactivateBusiness: (businessId: string, reason: string) =>
    requestJson<BusinessProfileRecord>(`/admin/business/${businessId}/reactivate`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  updateBusinessControls: (businessId: string, payload: Record<string, unknown>) =>
    requestJson<BusinessProfileRecord>(`/admin/business/${businessId}/controls`, {
      method: 'PATCH',
      scope: 'admin',
      body: payload,
    }),
  listPricingTiers: () =>
    requestJson<
      Array<{
        id: string;
        tierCode: string;
        tierName: string;
        description: string | null;
        applicableBusinessCategories: string[];
        isActive: boolean;
        effectiveFrom: string;
        effectiveTo: string | null;
        variantPriceTiers: Array<{
          id: string;
          productVariantId: string;
          minQuantity: number;
          maxQuantity: number | null;
          unitPricePaise: number;
          currency: string;
          effectiveFrom: string;
          effectiveTo: string | null;
          isActive: boolean;
          approvalStatus: string;
          changeReason: string;
        }>;
      }>
    >('/admin/business/pricing-tiers', { scope: 'admin' }),
  createPricingTier: (payload: Record<string, unknown>) =>
    requestJson('/admin/business/pricing-tiers', {
      method: 'POST',
      scope: 'admin',
      body: payload,
    }),
  createPricingRuleProposal: (payload: Record<string, unknown>) =>
    requestJson('/admin/business/pricing-rules', {
      method: 'POST',
      scope: 'admin',
      body: payload,
    }),
  approvePricingRule: (ruleId: string, reason?: string) =>
    requestJson(`/admin/business/pricing-rules/${ruleId}/approve`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  rejectPricingRule: (ruleId: string, reason: string) =>
    requestJson(`/admin/business/pricing-rules/${ruleId}/reject`, {
      method: 'POST',
      scope: 'admin',
      body: { reason },
    }),
  assignPricingTier: (businessId: string, payload: Record<string, unknown>) =>
    requestJson(`/admin/business/${businessId}/pricing-assignment`, {
      method: 'POST',
      scope: 'admin',
      body: payload,
    }),
  getPricingHistory: () =>
    requestJson<{ items: Array<Record<string, unknown>>; total: number }>(
      '/admin/business/pricing-history',
      { scope: 'admin' },
    ),
};
