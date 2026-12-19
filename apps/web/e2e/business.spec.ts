import { expect, test } from '@playwright/test';

const B2B_ROUTES = [
  '/business',
  '/business/register',
  '/business/profile',
  '/business/documents',
  '/business/catalogue',
  '/business/cart',
  '/business/checkout',
  '/business/orders',
  '/admin/business',
  '/admin/business/applications',
  '/admin/business/pricing',
  '/admin/business/accounts',
];

for (const route of B2B_ROUTES) {
  test(`renders B2B portal route ${route}`, async ({ page }) => {
    await page.goto(route);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
}
