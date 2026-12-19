export const API_PREFIX = '/api/v1';
export const DEFAULT_API_ORIGIN = 'http://localhost:4000';

/**
 * Normalizes a configured backend origin (e.g. `NEXT_PUBLIC_API_URL`) so it never
 * contains trailing slashes or accidental `/api/v1` suffixes.
 */
export function normalizeApiOrigin(rawOrigin?: string): string {
  const candidate = (rawOrigin ?? process.env.NEXT_PUBLIC_API_URL ?? '').trim();
  const base = candidate.length > 0 ? candidate : DEFAULT_API_ORIGIN;
  let cleaned = base.replace(/\/+$/, '');

  // Strip one or more trailing `/api/v1` segments if someone configured the URL with the prefix.
  while (/\/api\/v1$/i.test(cleaned)) {
    cleaned = cleaned.slice(0, -API_PREFIX.length).replace(/\/+$/, '');
  }

  return cleaned;
}

/**
 * Returns the canonical API base URL ending with exactly one `/api/v1` prefix.
 * Example: `http://localhost:4000/api/v1`
 */
export function getApiBaseUrl(rawOrigin?: string): string {
  return `${normalizeApiOrigin(rawOrigin)}${API_PREFIX}`;
}

/**
 * Builds a complete backend API URL with exactly one `/api/v1` prefix.
 * Preserves query strings, fragments, and percent-encoded path parameters.
 */
export function buildApiUrl(path: string, rawOrigin?: string): string {
  const trimmed = path.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) {
    throw new Error(
      `buildApiUrl expects a relative API path, received absolute URL: ${trimmed}`,
    );
  }

  // Split path from query/hash without decoding or altering percent-encoding.
  const queryOrHashIndex = trimmed.search(/[?#]/);
  const rawPathname = queryOrHashIndex >= 0 ? trimmed.slice(0, queryOrHashIndex) : trimmed;
  const suffix = queryOrHashIndex >= 0 ? trimmed.slice(queryOrHashIndex) : '';

  let normalizedPath = rawPathname.startsWith('/') ? rawPathname : `/${rawPathname}`;

  // Collapse one or more leading `/api/v1` prefixes so we emit exactly one.
  while (/^\/api\/v1(\/|$)/i.test(normalizedPath)) {
    normalizedPath = normalizedPath.slice(API_PREFIX.length) || '/';
    if (!normalizedPath.startsWith('/')) {
      normalizedPath = `/${normalizedPath}`;
    }
  }

  return `${getApiBaseUrl(rawOrigin)}${normalizedPath === '/' ? '' : normalizedPath}${suffix}`;
}
