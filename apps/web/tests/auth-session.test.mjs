import assert from 'node:assert/strict';
import test from 'node:test';

// Standalone unit test mirroring apps/web/src/lib/auth-session.ts refresh/concurrency contract
// (zero runtime TS compilation needed under `node --test`).
function createAuthSessionController({ fetchImpl }) {
  const tokens = { customer: '', admin: '' };
  const inFlight = { customer: null, admin: null };
  const expired = [];

  async function refresh(scope) {
    if (inFlight[scope]) return inFlight[scope];
    const p = (async () => {
      try {
        const res = await fetchImpl('/api/v1/auth/refresh', {
          method: 'POST',
          credentials: 'include',
          body: JSON.stringify({ scope: scope === 'admin' ? 'staff' : 'customer' }),
        });
        if (!res.ok) {
          tokens[scope] = '';
          expired.push(scope);
          return null;
        }
        const data = await res.json();
        tokens[scope] = data.accessToken ?? '';
        return tokens[scope] || null;
      } finally {
        inFlight[scope] = null;
      }
    })();
    inFlight[scope] = p;
    return p;
  }

  async function authorizedFetch(path, init = {}, options = { scope: 'customer' }) {
    const scope = options.scope;
    const headers = { ...(init.headers ?? {}) };
    if (scope !== 'public' && tokens[scope]) {
      headers.authorization = `Bearer ${tokens[scope]}`;
    }
    const res = await fetchImpl(path, { ...init, headers });
    if (res.status === 401 && scope !== 'public' && !options._retried && !path.includes('/auth/')) {
      const nextToken = await refresh(scope);
      if (nextToken) {
        return fetchImpl(path, {
          ...init,
          headers: { ...(init.headers ?? {}), authorization: `Bearer ${nextToken}` },
        });
      }
    }
    return res;
  }

  return { tokens, expired, refresh, authorizedFetch };
}

test('coalesces concurrent 401 requests into a single refresh call', async () => {
  let refreshCalls = 0;
  const fetchImpl = async (url, init = {}) => {
    if (url === '/api/v1/auth/refresh') {
      refreshCalls++;
      await new Promise((r) => setTimeout(r, 20));
      return { ok: true, status: 200, json: async () => ({ accessToken: 'new-cust-tok' }) };
    }
    if (init.headers?.authorization === 'Bearer new-cust-tok') {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: false, status: 401, json: async () => ({ code: 'AUTHENTICATION_EXPIRED' }) };
  };

  const session = createAuthSessionController({ fetchImpl });
  session.tokens.customer = 'expired-tok';

  const results = await Promise.all([
    session.authorizedFetch('/api/v1/me', {}, { scope: 'customer' }),
    session.authorizedFetch('/api/v1/orders', {}, { scope: 'customer' }),
    session.authorizedFetch('/api/v1/cart', {}, { scope: 'customer' }),
  ]);

  assert.equal(refreshCalls, 1);
  assert.ok(results.every((r) => r.status === 200));
  assert.equal(session.tokens.admin, '');
});

test('stops retry loop on failed refresh and keeps customer/admin scopes isolated', async () => {
  let refreshCalls = 0;
  const fetchImpl = async (url) => {
    if (url === '/api/v1/auth/refresh') {
      refreshCalls++;
      return { ok: false, status: 401, json: async () => ({ code: 'AUTH_SESSION_REVOKED' }) };
    }
    return { ok: false, status: 401, json: async () => ({ code: 'AUTHENTICATION_EXPIRED' }) };
  };

  const session = createAuthSessionController({ fetchImpl });
  session.tokens.customer = 'old-cust';
  session.tokens.admin = 'valid-admin';

  const res = await session.authorizedFetch('/api/v1/me', {}, { scope: 'customer' });
  assert.equal(res.status, 401);
  assert.equal(refreshCalls, 1);
  assert.equal(session.tokens.customer, '');
  assert.equal(session.tokens.admin, 'valid-admin');
  assert.deepEqual(session.expired, ['customer']);
});
