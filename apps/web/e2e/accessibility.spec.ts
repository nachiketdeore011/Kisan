import { expect, test, type Page } from '@playwright/test';
import axe from 'axe-core';
import { mkdir, writeFile } from 'node:fs/promises';

const ROUTES = [
  '/',
  '/products',
  '/products/accessibility-test-product',
  '/search',
  '/cart',
  '/checkout',
  '/account',
  '/orders',
  '/wishlist',
  '/contact',
  '/offers',
  '/business',
  '/business/register',
  '/business/profile',
  '/business/documents',
  '/business/catalogue',
  '/business/cart',
  '/business/checkout',
  '/business/orders',
  '/admin',
  '/admin/analytics',
  '/admin/catalogue',
  '/admin/inventory',
  '/admin/orders',
  '/admin/reviews',
  '/admin/forecasting',
  '/admin/localization',
  '/admin/business',
  '/admin/business/applications',
  '/admin/business/pricing',
  '/admin/business/accounts',
  '/admin/promotions',
  '/admin/promotions/coupons',
  '/admin/content',
];

const TEST_PRODUCT = {
  id: 'accessibility-test-product-id',
  name: 'Accessibility Test Product',
  shortDescription: 'A locally mocked product for browser accessibility checks.',
  description: 'This fixture is used only by the isolated Playwright test.',
  ingredients: null,
  origin: null,
  storageInstructions: null,
  usageInstructions: null,
  category: { name: 'Test Foods', slug: 'test-foods' },
  verifiedClaims: [],
  variants: [
    {
      id: 'accessibility-test-variant-id',
      sku: 'ACCESSIBILITY-TEST-1',
      variantName: 'Test Pack',
      packageQuantity: 1,
      packageUnit: 'pack',
      sellingPricePaise: 10000,
      compareAtPricePaise: null,
      minOrderQuantity: 1,
      maxOrderQuantity: null,
      availableQuantity: 5,
      inStock: true,
    },
  ],
};

async function mockProductDetail(page: Page) {
  await page.route('**/api/v1/catalogue/products/accessibility-test-product', (route) =>
    route.fulfill({ json: TEST_PRODUCT }),
  );
  await page.route('**/api/v1/catalogue/products/accessibility-test-product-id/reviews', (route) =>
    route.fulfill({
      json: {
        summary: {
          averageRating: 0,
          totalReviews: 0,
          verifiedReviewCount: 0,
          distribution: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 },
        },
        items: [],
      },
    }),
  );
}

async function scanPage(page: Page, route: string) {
  await page.goto(route, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('main')).toBeVisible();
  await page.addScriptTag({ content: axe.source });
  const violations = await page.evaluate(async () => {
    const axeWindow = (window as unknown as { axe: typeof axe }).axe;
    const results = await axeWindow.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    return results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      description: violation.description,
      help: violation.help,
      helpUrl: violation.helpUrl,
      nodes: violation.nodes.map((node) => ({
        selector: node.target,
        html: node.html,
        failureSummary: node.failureSummary,
      })),
    }));
  });

  const report = {
    route,
    totalViolations: violations.length,
    violations,
  };
  const routeName = route === '/' ? 'home' : route.slice(1).replaceAll('/', '-');
  await mkdir('test-results/axe', { recursive: true });
  await writeFile(`test-results/axe/${routeName}.json`, JSON.stringify(report, null, 2), 'utf8');
  expect(violations, `Accessibility violations on ${route}`).toEqual([]);
}

for (const route of ROUTES) {
  test(`accessibility scan: ${route}`, async ({ page }) => {
    if (route === '/products/accessibility-test-product') {
      await mockProductDetail(page);
    }
    await scanPage(page, route);
  });
}

const RESPONSIVE_ROUTES = [
  '/',
  '/products',
  '/products/accessibility-test-product',
  '/cart',
  '/checkout',
  '/account',
  '/contact',
  '/business/catalogue',
  '/business/cart',
  '/business/checkout',
  '/admin/catalogue',
  '/admin/inventory',
  '/admin/promotions',
];

test('key storefront and portal routes fit mobile, tablet, and desktop viewports', async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await mockProductDetail(page);
    for (const route of RESPONSIVE_ROUTES) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      if (route === '/products') {
        await expect(page.getByRole('searchbox', { name: 'Search products' })).toBeVisible();
        await expect(page.getByRole('combobox', { name: 'Sort products' })).toBeVisible();
      }
      if (route === '/products/accessibility-test-product') {
        await expect(page.getByRole('button', { name: 'Test Pack (1pack)' })).toBeVisible();
      }
      const widths = await page.evaluate(() => ({
        content: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth,
      }));
      expect(
        widths.content,
        `Horizontal overflow on ${route} at ${viewport.width}px`,
      ).toBeLessThanOrEqual(widths.viewport);
    }
  }
});

test('product search and sorting controls are named and keyboard operable', async ({ page }) => {
  await page.goto('/products');
  const search = page.getByRole('searchbox', { name: 'Search products' });
  const sort = page.getByRole('combobox', { name: 'Sort products' });

  await expect(search).toBeVisible();
  await expect(sort).toBeVisible();
  await sort.focus();
  await expect(sort).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(sort).toHaveValue('price_asc');
});

test('product variant selection exposes its selected state', async ({ page }) => {
  await mockProductDetail(page);
  await page.goto('/products/accessibility-test-product');

  const variant = page.getByRole('button', { name: 'Test Pack (1pack)' });
  await expect(variant).toHaveAttribute('aria-pressed', 'true');
});
