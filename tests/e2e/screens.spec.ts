import { expect, test, type Page } from '@playwright/test';
import { startSeededApp, type E2eApp } from './app.js';

// Docs screenshots: SCREENSHOTS=1 pnpm test:e2e -g screens. Skipped in normal runs.
// Written to docs/screens/redesign/; the pre-redesign set in docs/screens/ stays as the "before".
test.skip(process.env.SCREENSHOTS !== '1', 'set SCREENSHOTS=1 to refresh docs/screens/redesign');
let e2e: E2eApp | undefined;
test.beforeAll(async () => {
  if (process.env.SCREENSHOTS === '1') e2e = await startSeededApp();
});
test.afterAll(async () => {
  await e2e?.close();
});
test.use({ viewport: { width: 1100, height: 680 }, deviceScaleFactor: 1 });

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `docs/screens/redesign/${name}.png`, animations: 'disabled' });

async function open(page: Page, theme: 'dark' | 'light', path: string, live = true): Promise<void> {
  await page.addInitScript((t) => {
    localStorage.setItem('fixitbro-theme', t);
  }, theme);
  const url = new URL(e2e?.url ?? '');
  url.pathname = path;
  await page.goto(url.toString());
  if (live) await expect(page.getByTestId('connection')).toHaveText('Live');
}

test.describe.configure({ mode: 'serial' });

test('screens: run one scan first', async ({ page }) => {
  await open(page, 'dark', '/');
  await page.getByRole('button', { name: /Re-scan/ }).click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await expect(page.getByRole('progressbar')).toHaveCount(0, { timeout: 45_000 });
});

for (const theme of ['dark', 'light'] as const) {
  test(`screens ${theme}`, async ({ page }) => {
    await open(page, theme, '/');
    await expect(page.getByTestId('health')).toBeVisible();
    await shot(page, `overview-${theme}`);

    await open(page, theme, '/issues');
    await expect(page.locator('[data-issue-row]').first()).toBeVisible();
    await shot(page, `feed-${theme}`);

    await open(page, theme, '/issues/console');
    await page.locator('[data-issue-row]', { hasText: "reading 'name'" }).first().click();
    await expect(page.getByTestId('diff')).toBeVisible();
    await page.getByTestId('diff').scrollIntoViewIfNeeded();
    await shot(page, `detail-${theme}`);

    // A section with nothing open shows the empty state.
    const empty = page.getByRole('heading', { name: 'No issues found' });
    for (const section of ['server', 'network', 'assets', 'seo', 'security']) {
      await open(page, theme, `/issues/${section}`);
      await expect(page.locator('[data-issue-row]').first().or(empty)).toBeVisible();
      if (await empty.isVisible()) break;
    }
    await expect(empty).toBeVisible();
    await shot(page, `empty-${theme}`);

    await open(page, theme, '/');
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
    await shot(page, `palette-${theme}`);
  });

  test(`screens ${theme}: offline and error`, async ({ page }) => {
    // Live updates drop: the last data stays and a banner offers to reconnect.
    await page.route('**/api/events**', (route) => route.abort());
    await open(page, theme, '/issues', false);
    await expect(page.getByText('Live updates paused')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-issue-row]').first()).toBeVisible();
    await shot(page, `offline-${theme}`);
    await page.unroute('**/api/events**');

    // The dashboard API cannot be reached on load: full error state with Retry.
    await page.route('**/api/state**', (route) => route.abort());
    await open(page, theme, '/', false);
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 30_000 });
    await shot(page, `error-${theme}`);
  });

  test(`screens ${theme}: mobile`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
    await open(page, theme, '/issues');
    await expect(page.locator('[data-issue-row]').first()).toBeVisible();
    await shot(page, `mobile-${theme}`);
  });
}
