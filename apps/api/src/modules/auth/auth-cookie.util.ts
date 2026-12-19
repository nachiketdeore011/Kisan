import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { EnvAuthCookieSameSite } from '../../config/env.schema';

export const CUSTOMER_REFRESH_COOKIE = 'kisan_customer_refresh';
export const STAFF_REFRESH_COOKIE = 'kisan_staff_refresh';
export const CSRF_COOKIE_NAME = 'kisan_csrf_token';
export const CSRF_HEADER_NAME = 'x-csrf-token';

export interface AuthCookieOptions {
  enabled: boolean;
  secure: boolean;
  sameSite: EnvAuthCookieSameSite;
  domain?: string;
  refreshTtlSeconds: number;
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) {
    return result;
  }
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) {
      continue;
    }
    const key = pair.slice(0, idx).trim();
    const rawValue = pair.slice(idx + 1).trim();
    if (!key) {
      continue;
    }
    try {
      result[key] = decodeURIComponent(rawValue);
    } catch {
      result[key] = rawValue;
    }
  }
  return result;
}

export function generateCsrfToken(): string {
  return randomBytes(24).toString('base64url');
}

export function verifyCsrfDoubleSubmit(req: Request): boolean {
  const cookies = parseCookieHeader(req.header('cookie'));
  const cookieToken = cookies[CSRF_COOKIE_NAME];
  const headerToken = req.header(CSRF_HEADER_NAME)?.trim();
  if (!cookieToken || !headerToken) {
    return false;
  }
  const a = Buffer.from(cookieToken, 'utf8');
  const b = Buffer.from(headerToken, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isOriginAllowedForCookieRefresh(
  req: Request,
  allowedOrigins: string[],
  environment: string,
): boolean {
  const origin = req.header('origin');
  if (!origin) {
    return true;
  }
  if (environment !== 'production' && allowedOrigins.includes('*')) {
    return true;
  }
  return allowedOrigins.includes(origin);
}

export function setAuthCookies(
  res: Response,
  scope: 'customer' | 'staff',
  refreshToken: string,
  options: AuthCookieOptions,
): string | undefined {
  if (!options.enabled) {
    return undefined;
  }
  const cookieName = scope === 'staff' ? STAFF_REFRESH_COOKIE : CUSTOMER_REFRESH_COOKIE;
  const csrfToken = generateCsrfToken();

  res.cookie(cookieName, refreshToken, {
    httpOnly: true,
    secure: options.secure,
    sameSite: options.sameSite,
    path: '/api/v1/auth',
    maxAge: options.refreshTtlSeconds * 1000,
    ...(options.domain ? { domain: options.domain } : {}),
  });

  // Readable by same-site JS to send back in x-csrf-token header on cookie refresh/logout.
  res.cookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: options.secure,
    sameSite: options.sameSite,
    path: '/',
    maxAge: options.refreshTtlSeconds * 1000,
    ...(options.domain ? { domain: options.domain } : {}),
  });

  return csrfToken;
}

export function clearAuthCookies(
  res: Response,
  scope: 'customer' | 'staff' | 'all',
  options: Pick<AuthCookieOptions, 'secure' | 'sameSite' | 'domain'>,
): void {
  const base = {
    secure: options.secure,
    sameSite: options.sameSite,
    ...(options.domain ? { domain: options.domain } : {}),
  };

  if (scope === 'customer' || scope === 'all') {
    res.clearCookie(CUSTOMER_REFRESH_COOKIE, { ...base, httpOnly: true, path: '/api/v1/auth' });
  }
  if (scope === 'staff' || scope === 'all') {
    res.clearCookie(STAFF_REFRESH_COOKIE, { ...base, httpOnly: true, path: '/api/v1/auth' });
  }
  if (scope === 'all') {
    res.clearCookie(CSRF_COOKIE_NAME, { ...base, httpOnly: false, path: '/' });
  }
}

export function readRefreshCookie(req: Request, scope?: 'customer' | 'staff'): string | undefined {
  const cookies = parseCookieHeader(req.header('cookie'));
  if (scope === 'staff') {
    return cookies[STAFF_REFRESH_COOKIE];
  }
  if (scope === 'customer') {
    return cookies[CUSTOMER_REFRESH_COOKIE];
  }
  return cookies[CUSTOMER_REFRESH_COOKIE] ?? cookies[STAFF_REFRESH_COOKIE];
}
