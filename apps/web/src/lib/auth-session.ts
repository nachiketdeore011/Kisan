import { buildApiUrl } from './api-url';

export type AuthScope = 'customer' | 'admin';

const TOKEN_STORAGE_KEYS: Record<AuthScope, string> = {
  customer: 'kisan_b2b_customer_token',
  admin: 'kisan_b2b_admin_token',
};

export const CSRF_COOKIE_NAME = 'kisan_csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const memoryTokens: Record<AuthScope, string> = {
  customer: '',
  admin: '',
};

const inFlightRefresh: Record<AuthScope, Promise<string | null> | null> = {
  customer: null,
  admin: null,
};

type SessionExpiredListener = (scope: AuthScope) => void;
const expiredListeners = new Set<SessionExpiredListener>();

export function onSessionExpired(listener: SessionExpiredListener): () => void {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}

function notifySessionExpired(scope: AuthScope): void {
  for (const listener of expiredListeners) {
    try {
      listener(scope);
    } catch {
      // ignore listener errors
    }
  }
}

export function getStoredToken(scope: AuthScope): string {
  if (memoryTokens[scope]) {
    return memoryTokens[scope];
  }
  if (typeof window === 'undefined') {
    return '';
  }
  const fromSession = window.sessionStorage.getItem(TOKEN_STORAGE_KEYS[scope]) ?? '';
  if (fromSession) {
    memoryTokens[scope] = fromSession;
  }
  return fromSession;
}

export function setStoredToken(scope: AuthScope, token: string): void {
  const trimmed = token.trim();
  memoryTokens[scope] = trimmed;
  if (typeof window === 'undefined') {
    return;
  }
  if (!trimmed) {
    window.sessionStorage.removeItem(TOKEN_STORAGE_KEYS[scope]);
  } else {
    window.sessionStorage.setItem(TOKEN_STORAGE_KEYS[scope], trimmed);
  }
}

export function readCsrfCookie(): string {
  if (typeof document === 'undefined' || !document.cookie) {
    return '';
  }
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === CSRF_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return '';
}

function isAuthEndpointPath(pathOrUrl: string): boolean {
  return (
    pathOrUrl.includes('/auth/refresh') ||
    pathOrUrl.includes('/auth/customer/send-otp') ||
    pathOrUrl.includes('/auth/customer/verify-otp') ||
    pathOrUrl.includes('/auth/staff/login') ||
    pathOrUrl.includes('/auth/guest-order/')
  );
}

export async function refreshAccessToken(
  scope: AuthScope,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const existing = inFlightRefresh[scope];
  if (existing) {
    return existing;
  }

  const refreshPromise = (async (): Promise<string | null> => {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const csrf = readCsrfCookie();
      if (csrf) {
        headers[CSRF_HEADER_NAME] = csrf;
      }

      const res = await fetchImpl(buildApiUrl('/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ scope: scope === 'admin' ? 'staff' : 'customer' }),
      });

      if (!res.ok) {
        setStoredToken(scope, '');
        notifySessionExpired(scope);
        return null;
      }

      const data = (await res.json()) as { accessToken?: string };
      if (!data.accessToken) {
        setStoredToken(scope, '');
        notifySessionExpired(scope);
        return null;
      }

      setStoredToken(scope, data.accessToken);
      return data.accessToken;
    } catch {
      return null;
    } finally {
      inFlightRefresh[scope] = null;
    }
  })();

  inFlightRefresh[scope] = refreshPromise;
  return refreshPromise;
}

export async function authorizedFetch(
  path: string,
  init: RequestInit = {},
  options: {
    scope: AuthScope | 'public';
    skipRefresh?: boolean;
    fetchImpl?: typeof fetch;
    _retried?: boolean;
  },
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = new Headers(init.headers);

  if (options.scope !== 'public') {
    const token = getStoredToken(options.scope);
    if (token && !headers.has('authorization')) {
      headers.set('authorization', `Bearer ${token}`);
    }
  }

  const url = buildApiUrl(path);
  const res = await fetchImpl(url, {
    ...init,
    credentials: init.credentials ?? 'include',
    headers,
  });

  if (
    res.status === 401 &&
    options.scope !== 'public' &&
    !options.skipRefresh &&
    !options._retried &&
    !isAuthEndpointPath(path)
  ) {
    const renewedToken = await refreshAccessToken(options.scope, fetchImpl);
    if (renewedToken) {
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set('authorization', `Bearer ${renewedToken}`);
      return fetchImpl(url, {
        ...init,
        credentials: init.credentials ?? 'include',
        headers: retryHeaders,
      });
    }
  }

  return res;
}

export async function logoutSession(
  scope: AuthScope,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  try {
    const headers: Record<string, string> = {};
    const token = getStoredToken(scope);
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const csrf = readCsrfCookie();
    if (csrf) {
      headers[CSRF_HEADER_NAME] = csrf;
    }
    await fetchImpl(buildApiUrl('/auth/logout'), {
      method: 'POST',
      credentials: 'include',
      headers,
    });
  } catch {
    // Always clear local session access token even if backend call fails.
  } finally {
    setStoredToken(scope, '');
  }
}

export function resetAuthSessionForTesting(): void {
  memoryTokens.customer = '';
  memoryTokens.admin = '';
  inFlightRefresh.customer = null;
  inFlightRefresh.admin = null;
  expiredListeners.clear();
}
