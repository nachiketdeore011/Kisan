export const PRODUCT_CATEGORIES = [
  'cold-pressed-oils',
  'sendriya-gul',
  'pink-salt',
  'cow-ghee',
  'raw-honey',
  'spices-condiments',
] as const;

export type ProductCategorySlug = (typeof PRODUCT_CATEGORIES)[number];

export const MEASUREMENT_UNITS = ['ml', 'L', 'g', 'kg', 'unit'] as const;

export type MeasurementUnit = (typeof MEASUREMENT_UNITS)[number];

export const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  'PACKED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];
