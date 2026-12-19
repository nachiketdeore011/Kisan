import { expect, test } from '@playwright/test';

const PROMO_ROUTES = ['/offers', '/cart', '/admin/promotions', '/admin/promotions/coupons'];

for (const route of PROMO_ROUTES) {
  test(`renders promotion portal route ${route}`, async ({ page }) => {
    await page.goto(route);
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
}
