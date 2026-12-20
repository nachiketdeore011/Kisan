import { expect, test } from '@playwright/test';
import axe from 'axe-core';
import { mkdir, writeFile } from 'node:fs/promises';

const ROUTES = ['/', '/products', '/search', '/cart', '/checkout', '/account', '/admin'];

test('core routes have no detectable automated accessibility violations', async ({ page }) => {
  const report: Array<{ route: string; violations: unknown[] }> = [];
  for (const route of ROUTES) {
    await page.goto(route);
    await page.addScriptTag({ content: axe.source });
    const results = await page.evaluate(async () => {
      const axeWindow = (window as unknown as { axe: typeof axe }).axe;
      return axeWindow.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
      });
    });

    report.push({ route, violations: results.violations });
    expect(results.violations, `Accessibility violations on ${route}`).toEqual([]);
  }
  await mkdir('test-results', { recursive: true });
  await writeFile(
    'test-results/axe-results.json',
    JSON.stringify(report, null, 2),
    'utf8',
  );
});

test('homepage has no horizontal overflow across responsive viewports', async ({ page }) => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 768, height: 1024 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow, `Horizontal overflow at ${viewport.width}px`).toBe(false);
  }
});
