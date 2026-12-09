import AxeBuilder from '@axe-core/playwright';
import { startSeededApp, type E2eApp } from './app.js';
import { expect, test, type Page } from './theme.js';

const SECRET = 'FAKE_API_KEY_EXAMPLE_123456';

// A fresh seeded instance per theme project, so the scan test sees new issues in both runs.
let e2e: E2eApp;
test.beforeAll(async () => {
  e2e = await startSeededApp();
});
test.afterAll(async () => {
  await e2e.close();
});

function dashboardUrl(): string {
  return e2e.url;
}

async function open(page: Page, path = '/'): Promise<void> {
  const url = new URL(dashboardUrl());
  url.pathname = path;
  await page.goto(url.toString());
  await expect(page.getByTestId('connection')).toHaveText('Live');
}

async function axe(page: Page, include?: string) {
  // Let enter animations finish: axe would measure contrast mid-fade.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished),
    ),
  );
  const builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']);
  const result = await (include === undefined ? builder : builder.include(include)).analyze();
  return result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
}

test.describe.configure({ mode: 'serial' });

test('opens with the token, strips it from the address bar, never shows it', async ({ page }) => {
  await open(page);
  expect(page.url()).not.toContain('#token');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  // A reload has no token: the page explains how to get a new link.
  await page.reload();
  await expect(
    page.getByRole('heading', { name: /Open the dashboard from your AI tool/ }),
  ).toBeVisible();
});

test('runs a scan; issues stream in and are announced', async ({ page }) => {
  await open(page, '/issues');
  const rows = page.locator('[data-issue-row]');
  // The seed holds console errors only: wait for them, so `before` is the loaded list, not 0.
  await expect(rows.filter({ hasText: "reading 'name'" }).first()).toBeVisible();
  const before = await rows.count();
  expect(before).toBeGreaterThan(0);
  const missingTitle = rows.filter({ hasText: 'Page has no <title>' });
  await expect(missingTitle).toHaveCount(0);
  const rescan = page.getByRole('button', { name: /Scan now/ });
  await rescan.click();
  await expect(page.getByRole('progressbar', { name: 'Scan progress' })).toBeVisible();
  // The full scan adds findings the seed never had, such as the SEO check on <title>.
  await expect(missingTitle.first()).toBeVisible({ timeout: 45_000 });
  await expect.poll(() => rows.count()).toBeGreaterThan(before);
  await expect(page.getByTestId('announcer')).toContainText(/New .* issue/);
  await expect(page.getByRole('progressbar')).toHaveCount(0, { timeout: 45_000 });
  await expect(page.getByTestId('scan-announcer')).toHaveText(
    /^Scan finished: \d+ issues?, \d+ critical$/,
  );
  // Cooldown: the second scan is refused with a countdown, not queued.
  await page.getByRole('button', { name: /Scan now/ }).click();
  await expect(page.getByText(/Wait \d+ s/).first()).toBeVisible();
});

test('overview risk list: severity in a fixed column, every title starts on one line', async ({
  page,
}) => {
  await open(page);
  const titles = page.locator('[data-risk-title]');
  await expect(titles.first()).toBeVisible();
  const lefts = await titles.evaluateAll((els) =>
    els.map((el) => Math.round(el.getBoundingClientRect().left)),
  );
  expect(lefts.length).toBeGreaterThan(1);
  expect(new Set(lefts).size).toBe(1);
});

test('detail panel: location, redacted evidence, diff; assisted issues explain the AI patch', async ({
  page,
}) => {
  await open(page, '/issues/console');
  await page.locator('[data-issue-row]', { hasText: "reading 'name'" }).first().click();
  const detail = page.getByTestId('detail');
  await expect(detail.getByTestId('location')).toHaveText(/app\.js:5/);
  const diff = detail.getByTestId('diff');
  await expect(diff).toBeVisible();
  // The changed characters are marked and on screen: the diff wraps instead of scrolling sideways.
  await expect(diff.locator('mark').filter({ visible: true }).first()).toHaveText('?');
  expect(await diff.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // Line numbers stay a narrow gutter; the code gets the rest of the width.
  const gutter = await diff.evaluate(
    (el) => [...el.querySelectorAll('td')].find((td) => td.offsetParent !== null)?.offsetWidth,
  );
  expect(gutter).toBeLessThan(64);
  // Evidence wraps at word boundaries, never mid-word.
  expect(
    await detail.getByTestId('evidence').evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.wordBreak, s.overflowWrap];
    }),
  ).toEqual(['normal', 'break-word']);
  // Desktop: the panel is at least 460px wide.
  expect((await detail.boundingBox())?.width).toBeGreaterThanOrEqual(460);
  await expect(detail.getByRole('button', { name: 'Copy issue details' })).toBeEnabled();
  await expect(detail.getByRole('button', { name: 'Preview fix' })).toHaveCount(0);
  await expect(detail.getByText(/FixItBro does not guess code here/)).toBeVisible();
  // Enabled outline buttons are full-contrast text, never faded like a disabled one.
  const faded = await detail.evaluate((root) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--fg)';
    document.body.append(probe);
    const fg = getComputedStyle(probe).color;
    probe.remove();
    return [...root.querySelectorAll<HTMLButtonElement>('button.border-line-control:enabled')]
      .filter((b) => getComputedStyle(b).color !== fg || getComputedStyle(b).opacity !== '1')
      .map((b) => b.innerText);
  });
  expect(faded).toEqual([]);
  expect(await page.content()).not.toContain(SECRET);
  // Every issue's evidence, too.
  for (const row of await page.locator('[data-issue-row]').all()) {
    await row.click();
    expect(await detail.innerText()).not.toContain(SECRET);
  }
  expect(await axe(page, '[data-testid="detail"]')).toEqual([]);
});

test('ignore hides an issue; un-ignore brings it back', async ({ page }) => {
  await open(page, '/issues');
  const first = page.locator('[data-issue-row]').first();
  const title = (await first.getByTestId('issue-title').innerText()).trim();
  const id = await first.getAttribute('data-issue-row');
  await first.click();
  const detail = page.getByTestId('detail');
  await detail.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Ignore issue' }).click();
  await expect(detail.getByText(/Issue ignored/)).toBeVisible();
  await expect(page.locator(`[data-issue-row="${String(id)}"]`)).toHaveCount(0);
  await page.getByLabel('Status').selectOption('ignored');
  // The panel stayed open on the ignored issue; its row comes back already expanded.
  await expect(page.locator(`[data-issue-row="${String(id)}"]`)).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(detail).toContainText(title);
  await detail.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Stop ignoring' }).click();
  await page
    .getByRole('search', { name: 'Filter issues' })
    .getByRole('button', { name: 'Clear all filters' })
    .click();
  await expect(page.locator(`[data-issue-row="${String(id)}"]`)).toHaveCount(1);
});

test('search, no results and Clear all', async ({ page }) => {
  await open(page, '/issues');
  await page.getByLabel('Search').fill('zzzz-no-such-issue');
  await expect(page.getByRole('heading', { name: 'No issues match these filters' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear all filters' }).last().click();
  await expect(page.locator('[data-issue-row]').first()).toBeVisible();
  await expect(page.getByLabel('Search')).toHaveValue('');
});

test('mobile: filters behind a toggle, Clear all only when narrowed, four tabs plus More', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await open(page, '/issues');
  const clear = page.getByRole('button', { name: 'Clear all filters' });
  await expect(clear).toHaveCount(0);
  await expect(page.getByLabel('Category')).toBeHidden();
  const toggle = page.getByRole('button', { name: /^Filters/ });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.getByLabel('Category').selectOption('console');
  await expect(toggle).toHaveText('Filters (1)');
  expect(await axe(page)).toEqual([]);
  await clear.click();
  await expect(clear).toHaveCount(0);
  await expect(page.getByLabel('Search')).toBeFocused();

  const nav = page.getByRole('navigation', { name: 'Sections' });
  await expect(nav.getByRole('link')).toHaveCount(4);
  // Four tabs and More fit: no sideways scrolling.
  expect(await nav.locator('ul').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await nav.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await nav.getByRole('button', { name: 'More' }).click();
  await expect(page.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('load error says how to start FixItBro and Retry recovers', async ({ page }) => {
  await page.route('**/api/state**', (route) => route.abort());
  const url = new URL(dashboardUrl());
  await page.goto(url.toString());
  await expect(page.getByRole('heading', { name: 'FixItBro is not running' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole('alert')).toContainText('pnpm dashboard');
  await expect(page.getByRole('alert')).toContainText('open the fixitbro dashboard');
  expect(await axe(page)).toEqual([]);
  await page.unroute('**/api/state**');
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
});

test('theme switches instantly and survives a reload without flashing', async ({ page, theme }) => {
  await open(page);
  const html = page.locator('html');
  const next = theme === 'dark' ? 'light' : 'dark';
  const shows = async (t: string) => {
    if (t === 'light') await expect(html).toHaveClass(/light/);
    else await expect(html).not.toHaveClass(/light/);
  };
  await shows(theme);
  await page.getByRole('button', { name: `Switch to ${next} theme` }).click();
  await shows(next);
  expect(await page.evaluate(() => localStorage.getItem('fixitbro-theme'))).toBe(next);
  // Only the theme is stored: never the token.
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/token/i);
  await page.reload();
  await shows(next);
});

/** Placeholder text vs the background it sits on, for every visible input with a placeholder. */
async function placeholderContrast(page: Page): Promise<{ placeholder: string; ratio: number }[]> {
  return page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (ctx === null) throw new Error('no canvas');
    // Composite onto the canvas so alpha and any color space resolve to plain sRGB.
    const paint = (colors: string[]): number[] => {
      for (const c of colors) {
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const lum = (rgb: number[]) => {
      const [r = 0, g = 0, b = 0] = rgb.map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const backgrounds = (el: Element | null): string[] => {
      const out: string[] = [];
      for (let e = el; e !== null; e = e.parentElement)
        out.unshift(getComputedStyle(e).backgroundColor);
      return out;
    };
    return [...document.querySelectorAll<HTMLInputElement>('input[placeholder]')]
      .filter((el) => el.checkVisibility())
      .map((el) => {
        const bgLayers = backgrounds(el);
        const bg = paint(['#fff', ...bgLayers]);
        const fg = paint(['#fff', ...bgLayers, getComputedStyle(el, '::placeholder').color]);
        const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
        return { placeholder: el.placeholder, ratio: ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05) };
      });
  });
}

test('placeholders keep text contrast (>= 4.5:1) in filters and the command palette', async ({
  page,
}) => {
  await open(page, '/issues');
  await expect(page.getByLabel('Search')).toBeVisible();
  const filters = await placeholderContrast(page);
  expect(filters.map((p) => p.placeholder)).toEqual(
    expect.arrayContaining(['Title or hint', 'src/app']),
  );
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('combobox', { name: 'Type a command' })).toBeVisible();
  const palette = await placeholderContrast(page);
  expect(palette.map((p) => p.placeholder)).toContain('Scan now, fix all, theme…');
  const low = [...filters, ...palette].filter((p) => p.ratio < 4.5);
  expect(low).toEqual([]);
});

test('command palette runs actions; invalid input shakes; focus returns', async ({ page }) => {
  await open(page);
  const opener = page.getByRole('button', { name: /Open command palette/ });
  await opener.focus();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole('combobox');
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute('placeholder', /Scan now/);
  await expect(dialog).toContainText('Enter run');
  await expect(dialog).toContainText('Esc close');
  await input.fill('nothing matches this');
  await input.press('Enter');
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await input.fill('go to history');
  await input.press('Enter');
  await expect(page.getByRole('heading', { name: 'History' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('keyboard only: j/k, Enter, Escape, ? help', async ({ page }) => {
  await open(page, '/issues');
  const firstRow = page.locator('[data-issue-row]').first();
  await expect(firstRow).toBeVisible();
  await page.keyboard.press('j');
  await expect(firstRow).toBeFocused();
  await page.keyboard.press('j');
  await expect(page.locator('[data-issue-row]').nth(1)).toBeFocused();
  await page.keyboard.press('k');
  await expect(firstRow).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#detail-title')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail')).toHaveCount(0);
  await expect(firstRow).toBeFocused();
  await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(help).toBeVisible();
  // Focus is trapped inside the dialog.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('Tab');
  expect(await help.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
});

test('404 page links back to Overview', async ({ page }) => {
  await open(page, '/nope');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to Overview' }).click();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
});

test('axe (WCAG 2.2 AA): no serious or critical violations on every page and state, dark and light', async ({
  page,
}) => {
  const results: Record<string, string[]> = {};
  const check = async (name: string, include?: string) => {
    results[name] = (await axe(page, include)).map((v) => v.id);
  };
  for (const theme of ['dark', 'light'] as const) {
    await page.addInitScript((t) => {
      localStorage.setItem('fixitbro-theme', t);
    }, theme);
    for (const path of ['/', '/issues', '/history', '/settings', '/nope']) {
      await open(page, path);
      await page.locator('main h1').first().waitFor();
      await check(`${theme} ${path}`);
    }
    await open(page, '/issues');
    await page.locator('[data-issue-row]').first().click();
    await expect(page.getByTestId('detail')).toBeVisible();
    await check(`${theme} detail`, '[data-testid="detail"]');
    await page.getByRole('banner').getByRole('button', { name: 'More' }).click();
    await check(`${theme} top bar menu`, '[role="menu"]');
    await page.keyboard.press('Escape');

    // No data yet: first-run and empty states.
    await page.route('**/api/state', async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...body, runs: [], issues: [] } });
    });
    for (const path of ['/', '/issues', '/history']) {
      await open(page, path);
      await page.locator('main h1, main h2').first().waitFor();
      await check(`${theme} no data ${path}`);
      // Never "Healthy 100" without data.
      if (path === '/') await expect(page.getByTestId('health-grade')).toHaveText('No data');
    }
    await page.unroute('**/api/state');
  }
  console.log(`[axe] ${JSON.stringify(results)}`);
  expect(Object.entries(results).filter(([, ids]) => ids.length > 0)).toEqual([]);
});

test('loads nothing from other origins: fonts are self-hosted; no CDNs, analytics or telemetry', async ({
  page,
}) => {
  const origin = new URL(dashboardUrl()).origin;
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await open(page);
  for (const name of ['All issues', 'Security', 'History', 'Settings', 'Overview']) {
    await page.getByRole('link', { name: new RegExp(`^${name}( \\d+)?$`) }).click();
    await expect(page.getByTestId('connection')).toHaveText('Live');
  }
  // Overview renders all three families: the fonts must load, and only from the dashboard.
  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(() =>
    [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '')),
  );
  for (const family of ['Geist Variable', 'Geist Mono Variable', 'Instrument Serif']) {
    expect(loaded).toContain(family);
  }
  expect(requests.some((u) => u.startsWith(`${origin}/`) && u.endsWith('.woff2'))).toBe(true);
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.filter((u) => !u.startsWith(`${origin}/`) && !u.startsWith('data:'))).toEqual([]);
});
