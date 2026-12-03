import { expect, test, type Page } from '@playwright/test';

// Docs screenshots: SCREENSHOTS=1 pnpm test:e2e -g screens. Skipped in normal runs.
test.skip(process.env.SCREENSHOTS !== '1', 'set SCREENSHOTS=1 to refresh docs/screens');
test.use({ viewport: { width: 1100, height: 680 }, deviceScaleFactor: 1 });

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `docs/screens/${name}.png`, animations: 'disabled' });

async function open(page: Page, theme: 'dark' | 'light', path: string): Promise<void> {
  await page.addInitScript((t) => {
    localStorage.setItem('fixitbro-theme', t);
  }, theme);
  const url = new URL(process.env.DASHBOARD_URL ?? '');
  url.pathname = path;
  await page.goto(url.toString());
  await expect(page.getByTestId('connection')).toHaveText('Live');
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
  });
}
