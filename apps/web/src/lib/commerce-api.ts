import { getApiBaseUrl, getStoredToken } from './business-api';

export interface ApiErrorEnvelope {
  statusCode: number;
  code: string;
  message: string;
  details: Array<{ field: string; code: string; message: string }>;
  requestId: string;
  timestamp: string;
}

export class CommerceApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(envelope: ApiErrorEnvelope) {
    super(envelope.message || 'Request failed');
    this.statusCode = envelope.statusCode;
    this.code = envelope.code;
  }
}

const GUEST_CART_KEY = 'kisan_guest_cart_token';

export function getGuestCartToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(GUEST_CART_KEY);
}

export function setGuestCartToken(token: string): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(GUEST_CART_KEY, token);
}

export async function commerceRequest<T>(
  path: string,
  init: RequestInit = {},
  options: { includeGuestCart?: boolean; scope?: 'customer' | 'admin' } = {},
): Promise<T> {
  const base = getApiBaseUrl().replace(/\/$/, '');
  const scope = options.scope ?? (path.includes('/admin/') ? 'admin' : 'customer');
  const token = getStoredToken(scope);
  const headers = new Headers(init.headers);
  if (!headers.has('content-type') && init.body) {
    headers.set('content-type', 'application/json');
  }
  if (token) {
    headers.set('authorization', `Bearer ${token}`);
  }
  if (options.includeGuestCart) {
    const guest = getGuestCartToken();
    if (guest) {
      headers.set('x-guest-cart-token', guest);
    }
  }

  const res = await fetch(`${base}${path}`, { ...init, headers });
  const text = await res.text();
  const parsed = text ? (JSON.parse(text) as unknown) : null;

  if (!res.ok) {
    const err = parsed as Partial<ApiErrorEnvelope> | null;
    throw new CommerceApiError({
      statusCode: res.status,
      code: err?.code ?? 'REQUEST_FAILED',
      message: err?.message ?? res.statusText,
      details: err?.details ?? [],
      requestId: err?.requestId ?? 'unknown',
      timestamp: err?.timestamp ?? new Date().toISOString(),
    });
  }

  return parsed as T;
}

export function formatRupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}
