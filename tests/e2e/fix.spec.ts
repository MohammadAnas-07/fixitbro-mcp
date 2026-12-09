import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from './theme.js';
import { startApp, type E2eApp } from './app.js';

// Own FixItBro + project copy: these tests write files, so the shared instance stays untouched.
let e2e: E2eApp;

function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === '.fixitbro') continue;
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else
        out.set(relative(root, abs), createHash('sha256').update(readFileSync(abs)).digest('hex'));
    }
  };
  walk(root);
  return out;
}

async function open(page: Page, path: string): Promise<void> {
  const url = new URL(e2e.url);
  url.pathname = path;
  await page.goto(url.toString());
  await expect(page.getByTestId('connection')).toHaveText('Live');
}

async function axe(page: Page, include: string) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished),
    ),
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .include(include)
    .analyze();
  return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  e2e = await startApp();
  await e2e.app.session.scan('full', { confirm: false });
});
test.afterAll(async () => {
  await e2e.close();
});

test('single fix: diff first, apply, live status, undo from the menu', async ({ page }) => {
  const start = snapshot(e2e.root);
  await open(page, '/issues');
  await page
    .locator('[data-issue-row]', { hasText: /Missing <title>|title/i })
    .first()
    .click();
  const detail = page.getByTestId('detail');
  await detail.getByRole('button', { name: 'Preview fix' }).click();
  const plan = detail.getByTestId('fix-plan');
  await expect(plan.getByTestId('diff')).toBeVisible();
  expect(await axe(page, '[data-testid="detail"]')).toEqual([]);
  expect(snapshot(e2e.root)).toEqual(start); // The diff alone writes nothing.

  await plan.getByRole('button', { name: 'Apply fix' }).click();
  await expect(detail.getByTestId('fix-status')).toHaveText(/Verified/, { timeout: 45_000 });
  await expect(page.getByTestId('fix-announcer')).toContainText(/Verified/);
  await expect(page.getByTestId('undo-toast')).toBeVisible();
  expect(snapshot(e2e.root)).not.toEqual(start);

  await detail.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Undo fix' }).click();
  await expect(detail.getByTestId('fix-status')).toHaveText(/Undone/);
  expect(snapshot(e2e.root)).toEqual(start);
});

test('a fix that fails after the preview shows a failed-fix notice in the feed', async ({
  page,
}) => {
  await open(page, '/issues');
  await page
    .locator('[data-issue-row]', { hasText: /Missing <title>|title/i })
    .first()
    .click();
  const detail = page.getByTestId('detail');
  await detail.getByRole('button', { name: 'Preview fix' }).click();
  const plan = detail.getByTestId('fix-plan');
  await expect(plan.getByTestId('diff')).toBeVisible();
  const index = join(e2e.root, 'index.html');
  const original = readFileSync(index);
  writeFileSync(index, Buffer.concat([original, Buffer.from('<!-- edited -->')])); // Plan is now stale.
  try {
    await plan.getByRole('button', { name: 'Apply fix' }).click();
    const notice = page.getByTestId('fix-failed');
    await expect(notice).toContainText(/Fix failed.*File changed, re-plan/);
    expect(await axe(page, '[data-testid="fix-failed"]')).toEqual([]);
  } finally {
    writeFileSync(index, original);
  }
});

test('Fix all, keyboard only: confirm dialog, live progress, undo toast restores every byte', async ({
  page,
}) => {
  const start = snapshot(e2e.root);
  await open(page, '/issues');
  const fixAll = page.getByRole('button', { name: 'Fix all' });
  await fixAll.focus();
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Fix all issues' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/A backup of each file is made first/);
  await expect(dialog.getByRole('list', { name: 'Files that will change' })).toContainText(
    'index.html',
  );
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  expect(await axe(page, '[role="dialog"]')).toEqual([]);
  expect(snapshot(e2e.root)).toEqual(start);

  const confirm = dialog.getByRole('button', { name: /^Fix \d+ issues?$/ });
  for (let i = 0; i < 6 && !(await confirm.evaluate((el) => el === document.activeElement)); i += 1)
    await page.keyboard.press('Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('fix-progress')).toContainText(/\d+ of \d+ fixed/);
  await expect(page.getByTestId('fix-announcer')).not.toBeEmpty();
  const toast = page.getByTestId('undo-toast');
  await expect(toast).toContainText(/Fix all changed \d+ issues/, { timeout: 90_000 });
  await expect(page.getByTestId('fix-progress')).toHaveCount(0);
  expect(await axe(page, '[data-testid="undo-toast"]')).toEqual([]);
  expect(snapshot(e2e.root)).not.toEqual(start);

  await toast.getByRole('button', { name: 'Undo' }).focus();
  await page.keyboard.press('Enter');
  await expect(toast).toHaveCount(0);
  expect(snapshot(e2e.root)).toEqual(start);
});

test('History lists the run and its fixes with status', async ({ page }) => {
  await open(page, '/history');
  await expect(page.getByRole('region', { name: /Fix all run/ })).toContainText('Undone');
  await expect(page.getByTestId('history-fix').first()).toBeVisible();
  expect(await axe(page, 'main')).toEqual([]);
});

test('keyboard-only walk-through: scan, open issue, preview, apply, undo, history', async ({
  page,
}) => {
  const start = snapshot(e2e.root);
  await open(page, '/issues');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const command = async (text: string): Promise<void> => {
    await page.keyboard.press('Control+k');
    await expect(palette).toBeVisible();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await expect(palette).toHaveCount(0);
  };

  // 1. Scan: Tab from the top of the page to the top bar's Scan now, Enter.
  const scanNow = page.getByRole('banner').getByRole('button', { name: 'Scan now' });
  for (
    let i = 0;
    i < 30 && !(await scanNow.evaluate((el) => el === document.activeElement));
    i += 1
  )
    await page.keyboard.press('Tab');
  await expect(scanNow).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Scan progress')).toBeVisible();
  await expect(page.getByLabel('Scan progress')).toHaveCount(0, { timeout: 90_000 });
  const rows = page.locator('[data-issue-row]');
  await expect(rows.first()).toBeVisible();

  // 2. Open an issue that has an automatic fix: j to the row, Enter.
  const target = rows.filter({ hasText: /Missing <title>|title/i }).first();
  const index = await target.evaluate((el) =>
    [...document.querySelectorAll('[data-issue-row]')].indexOf(el),
  );
  for (let i = 0; i <= index; i += 1) await page.keyboard.press('j');
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
  const detail = page.getByTestId('detail');
  await expect(page.locator('#detail-title')).toBeFocused();

  // 3. Fix: Tab to "Preview fix", Enter; Tab to "Apply fix", Enter.
  const tabTo = async (name: string | RegExp, maxTabs = 25): Promise<void> => {
    const button = detail.getByRole('button', { name });
    for (
      let i = 0;
      i < maxTabs && !(await button.evaluate((el) => el === document.activeElement));
      i += 1
    )
      await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await page.keyboard.press('Enter');
  };
  await tabTo('Preview fix');
  await expect(detail.getByTestId('fix-plan')).toBeFocused();
  await expect(detail.getByTestId('fix-plan').getByTestId('diff')).toBeVisible();
  await tabTo('Apply fix', 3); // Next to the plan, not a wrap around the page.
  await expect(detail.getByTestId('fix-status')).toHaveText(/Verified/, { timeout: 45_000 });
  expect(snapshot(e2e.root)).not.toEqual(start);

  // 4. Undo: Tab to "More", Enter, arrow to "Undo fix", Enter.
  await tabTo('More');
  const undo = page.getByRole('menuitem', { name: 'Undo fix' });
  for (let i = 0; i < 5 && !(await undo.evaluate((el) => el === document.activeElement)); i += 1)
    await page.keyboard.press('ArrowDown');
  await expect(undo).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(detail.getByTestId('fix-status')).toHaveText(/Undone/);
  expect(snapshot(e2e.root)).toEqual(start);

  // 5. History: Escape closes the panel, palette goes to History.
  await page.keyboard.press('Escape');
  await command('Go to History');
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await expect(page.getByTestId('history-fix').first()).toContainText(/Undone/);
  expect(await axe(page, 'main')).toEqual([]);
});
