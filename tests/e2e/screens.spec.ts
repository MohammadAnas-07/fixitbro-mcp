import { expect, test, type Page } from '@playwright/test';
import { startSeededApp, type E2eApp } from './app.js';

// Docs screenshots: SCREENSHOTS=1 pnpm test:e2e -g screens --project dark. Skipped in normal runs.
// Written to docs/screens/redesign/ as JPEG (quality 75, 1x) to keep the repo small:
// Overview, Issues and History at 360, 1024 and 1440 px, both themes, plus the detail panel.
test.skip(process.env.SCREENSHOTS !== '1', 'set SCREENSHOTS=1 to refresh docs/screens/redesign');
let e2e: E2eApp | undefined;
test.beforeAll(async () => {
  if (process.env.SCREENSHOTS === '1') e2e = await startSeededApp();
});
test.afterAll(async () => {
  await e2e?.close();
});
test.use({ deviceScaleFactor: 1 });

const WIDTHS = [
  [360, 780],
  [1024, 768],
  [1440, 900],
] as const;

const shot = (page: Page, name: string) =>
  page.screenshot({
    path: `docs/screens/redesign/${name}.jpg`,
    type: 'jpeg',
    quality: 75,
    animations: 'disabled',
  });

async function open(page: Page, theme: 'dark' | 'light', path: string): Promise<void> {
  await page.addInitScript((t) => {
    localStorage.setItem('fixitbro-theme', t);
    localStorage.removeItem('fixitbro-filters');
  }, theme);
  const url = new URL(e2e?.url ?? '');
  url.pathname = path;
  await page.goto(url.toString());
  await expect(page.getByTestId('connection')).toHaveText('Live');
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
}

test.describe.configure({ mode: 'serial' });

test('screens: run one scan first', async ({ page }) => {
  await open(page, 'dark', '/');
  await page.getByRole('button', { name: /Scan now/ }).click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0, { timeout: 45_000 });
});

for (const theme of ['dark', 'light'] as const) {
  for (const [width, height] of WIDTHS) {
    test(`screens ${theme} ${String(width)}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, theme, '/');
      await expect(page.getByTestId('health')).toBeVisible();
      await shot(page, `overview-${String(width)}-${theme}`);

      await open(page, theme, '/issues');
      await expect(page.locator('[data-issue-row]').first()).toBeVisible();
      await shot(page, `issues-${String(width)}-${theme}`);

      await open(page, theme, '/history');
      await expect(page.getByRole('table', { name: 'Scans' })).toBeVisible();
      await shot(page, `history-${String(width)}-${theme}`);
    });
  }

  test(`screens ${theme} detail`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, theme, '/issues/console');
    await page.locator('[data-issue-row]', { hasText: "reading 'name'" }).first().click();
    await expect(page.getByTestId('diff')).toBeVisible();
    await shot(page, `detail-1440-${theme}`);
  });
}
