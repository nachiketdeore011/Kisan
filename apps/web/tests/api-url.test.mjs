import assert from 'node:assert/strict';
import test from 'node:test';
import { buildApiUrl, getApiBaseUrl, normalizeApiOrigin } from '../src/lib/api-url.ts';

test('normalizeApiOrigin strips trailing slashes and accidental /api/v1 suffixes', () => {
  assert.equal(normalizeApiOrigin('http://localhost:4000'), 'http://localhost:4000');
  assert.equal(normalizeApiOrigin('http://localhost:4000/'), 'http://localhost:4000');
  assert.equal(normalizeApiOrigin('http://localhost:4000/api/v1'), 'http://localhost:4000');
  assert.equal(normalizeApiOrigin('http://localhost:4000/api/v1/'), 'http://localhost:4000');
  assert.equal(normalizeApiOrigin('http://localhost:4000/api/v1/api/v1'), 'http://localhost:4000');
  assert.equal(normalizeApiOrigin(''), 'http://localhost:4000');
});

test('getApiBaseUrl always ends with exactly one /api/v1 prefix', () => {
  assert.equal(getApiBaseUrl('http://localhost:4000'), 'http://localhost:4000/api/v1');
  assert.equal(getApiBaseUrl('http://localhost:4000/api/v1'), 'http://localhost:4000/api/v1');
  assert.equal(getApiBaseUrl('https://api.example.com/'), 'https://api.example.com/api/v1');
});

test('buildApiUrl avoids duplicate /api/v1 prefixes across path styles', () => {
  assert.equal(
    buildApiUrl('/catalogue/products', 'http://localhost:4000'),
    'http://localhost:4000/api/v1/catalogue/products',
  );
  assert.equal(
    buildApiUrl('/api/v1/catalogue/products', 'http://localhost:4000'),
    'http://localhost:4000/api/v1/catalogue/products',
  );
  assert.equal(
    buildApiUrl('/api/v1/api/v1/catalogue/products', 'http://localhost:4000/api/v1'),
    'http://localhost:4000/api/v1/catalogue/products',
  );
  assert.equal(
    buildApiUrl('promotions/active', 'http://localhost:4000'),
    'http://localhost:4000/api/v1/promotions/active',
  );
});

test('buildApiUrl preserves query strings, fragments, and encoded path parameters', () => {
  assert.equal(
    buildApiUrl('/api/v1/search/products?q=wood%20pressed&page=2#results', 'http://localhost:4000'),
    'http://localhost:4000/api/v1/search/products?q=wood%20pressed&page=2#results',
  );
  assert.equal(
    buildApiUrl('/business/documents/file%20name.pdf?download=true', 'http://localhost:4000/api/v1'),
    'http://localhost:4000/api/v1/business/documents/file%20name.pdf?download=true',
  );
});

test('buildApiUrl rejects absolute external URLs', () => {
  assert.throws(() => buildApiUrl('https://evil.example.com/steal', 'http://localhost:4000'));
  assert.throws(() => buildApiUrl('//evil.example.com/steal', 'http://localhost:4000'));
});
