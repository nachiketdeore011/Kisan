export interface ApiHealthResponse {
  status: 'ok';
  service: string;
  timestamp: string;
}

export const BRAND_IDENTITY = {
  companyName: 'KISAN Natural Foods',
  sellerModel: 'single-company-direct',
} as const;

export * from './payment-webhooks.js';
export * from './payment-refunds.js';
export * from './invoices.js';
export * from './credit-notes.js';
export * from './notifications.js';
