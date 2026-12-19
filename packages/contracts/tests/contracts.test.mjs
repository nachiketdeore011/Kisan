import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BRAND_IDENTITY,
  PAYMENT_REFUND_QUEUE_NAME,
  PAYMENT_WEBHOOK_MAX_RETRIES,
  PAYMENT_WEBHOOK_QUEUE_NAME,
} from '../dist/index.js';

test('BRAND_IDENTITY enforces single-company direct seller model', () => {
  assert.equal(BRAND_IDENTITY.companyName, 'KISAN Natural Foods');
  assert.equal(BRAND_IDENTITY.sellerModel, 'single-company-direct');
});

test('PAYMENT_WEBHOOK & PAYMENT_REFUND contracts export stable queue identifiers', () => {
  assert.equal(PAYMENT_WEBHOOK_QUEUE_NAME, 'payment-webhook-events');
  assert.equal(PAYMENT_WEBHOOK_MAX_RETRIES, 5);
  assert.equal(PAYMENT_REFUND_QUEUE_NAME, 'payment-refund-events');
});
