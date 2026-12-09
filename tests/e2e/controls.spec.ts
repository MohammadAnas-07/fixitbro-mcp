import { startApp, type E2eApp } from './app.js';
import { expect, test, type Page, type Theme } from './theme.js';

// Every control does something: each scene loads a page, finds every visible, enabled control in
// a scope, activates it on a fresh load and checks that something visible changed (route, panel,
// dialog, state attribute, focus, clipboard or a request). Runs in both theme projects.

let e2e: E2eApp;
let requests = 0;

// Not serial: one failing scene must not hide the others. Scenes still run in order (1 worker).
test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

test.beforeAll(async () => {
  e2e = await startApp();
  await e2e.app.session.scan('full', { confirm: false });
});
test.afterAll(async () => {
  await e2e.close();
});
test.beforeEach(({ page }) => {
  page.on('request', (r) => {
    if (!r.url().includes('/api/events')) requests += 1;
  });
});

const CONTROLS =
  'button, a[href], select, input:not([type=hidden]), [role=option], [role=menuitem]';
/** Run after the rest of a scene: they start scans, write files or change issue state. */
const LAST = /Re-scan|Scan now|Apply fix|^button\|Fix #|Undo|Ignore issue|Stop ignoring/;

async function load(page: Page, path: string): Promise<void> {
  // A hash-only change would not reload the page, and the token is read once on load.
  await page.goto('about:blank');
  const url = new URL(e2e.url);
  url.pathname = path;
  await page.goto(url.toString());
  await expect(page.getByTestId('connection')).toHaveText('Live', { timeout: 60_000 });
  // Pages are lazy: wait for the real page, not the skeleton.
  await page.locator('main h1, main h2, main form').first().waitFor();
  await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
}

/** Stable name for a control across reloads: role, then its accessible name without numbers. */
function keysIn(page: Page, scope: string): Promise<string[]> {
  return page.evaluate(
    ([scopeSel, sel]) => {
      const seen = new Set<string>();
      for (const root of document.querySelectorAll<HTMLElement>(scopeSel)) {
        const own = root.matches(sel) ? [root] : [];
        for (const el of [...own, ...root.querySelectorAll<HTMLElement>(sel)]) {
          const disabled =
            (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';
          const visible =
            el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
          // Already selected: the page you are on, the active tab, the checked radio.
          const current =
            el.getAttribute('aria-current') === 'page' ||
            (el.getAttribute('aria-pressed') === 'true' && el.closest('[role=group]') !== null) ||
            (el instanceof HTMLInputElement && el.type === 'radio' && el.checked);
          if (disabled || !visible || current) continue;
          seen.add((window as unknown as { crawlKey: (e: Element) => string }).crawlKey(el));
        }
      }
      return [...seen];
    },
    [scope, CONTROLS] as const,
  );
}

async function installKey(page: Page): Promise<void> {
  await page.addInitScript(() => {
    // Remembered filters would carry one control's effect into the next fresh load.
    localStorage.removeItem('fixitbro-filters');
    (window as unknown as { crawlKey: (e: Element) => string }).crawlKey = (el: Element) => {
      const h = el as HTMLElement;
      if (h.dataset.issueRow !== undefined) return 'issue-row';
      if (h.dataset.riskRow !== undefined) return 'risk-row';
      const role = el.getAttribute('role') ?? el.tagName.toLowerCase();
      const type = el instanceof HTMLInputElement ? `:${el.type}` : '';
      const label =
        el instanceof HTMLInputElement || el instanceof HTMLSelectElement
          ? el.labels?.[0]?.textContent
          : undefined;
      const name = (el.getAttribute('aria-label') ?? label ?? h.innerText)
        .split(':')[0]
        ?.replace(/\d+/g, '#')
        .replace(/\s+/g, ' ')
        .trim();
      return `${role}${type}|${name ?? ''}`;
    };
  });
}

/** What a working control changes. Live clocks and hover are left out on purpose. */
async function signature(page: Page): Promise<string> {
  const dom = await page.evaluate(() => {
    const q = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
    const controls = q('button, a, select, input, [role=option]')
      .map((e) =>
        ['aria-pressed', 'aria-expanded', 'aria-selected', 'aria-current', 'aria-busy']
          .map((a) => e.getAttribute(a))
          .concat([String((e as HTMLInputElement).checked), (e as HTMLInputElement).value])
          .join(','),
      )
      .join(';');
    const regions = q(
      '[role=dialog], [role=menu], [role=alert], [role=status], [role=progressbar], [data-testid=detail], [data-testid=undo-toast], [data-testid=fix-plan], [data-testid=fix-status], main h1',
    )
      .map((e) => `${e.getAttribute('role') ?? ''}:${e.textContent}`)
      .join('|');
    const rows = q('[data-issue-row]')
      .map((e) => e.dataset.issueRow)
      .join(',');
    const a = document.activeElement;
    const focus = a === null ? '' : `${a.tagName}#${a.id}:${a.textContent.slice(0, 60)}`;
    return [location.href, document.documentElement.className, controls, regions, rows, focus];
  });
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  return JSON.stringify([...dom, clip, requests]);
}

async function activate(page: Page, scope: string, key: string): Promise<boolean> {
  const handle = await page.evaluateHandle(
    ([scopeSel, sel, k]) => {
      const crawlKey = (window as unknown as { crawlKey: (e: Element) => string }).crawlKey;
      for (const root of document.querySelectorAll<HTMLElement>(scopeSel)) {
        const own = root.matches(sel) ? [root] : [];
        for (const el of [...own, ...root.querySelectorAll<HTMLElement>(sel)]) {
          if (crawlKey(el) === k && el.getClientRects().length > 0) return el;
        }
      }
      return null;
    },
    [scope, CONTROLS, key] as const,
  );
  const el = handle.asElement();
  if (el === null) return false;
  const tag = await el.evaluate((e) => e.tagName);
  const type = await el.evaluate((e) => (e instanceof HTMLInputElement ? e.type : ''));
  await el.evaluate((e) => {
    e.focus();
  });
  const before = await signature(page);
  if (tag === 'SELECT') {
    const values = await el.evaluate((e) =>
      [...(e as HTMLSelectElement).options].map((o) => o.value),
    );
    const now = await el.inputValue();
    await el.selectOption(values.find((v) => v !== now) ?? now);
  } else if (type === 'radio' || type === 'checkbox') {
    await el.check();
  } else if (tag === 'INPUT') {
    const value = await el.inputValue();
    await el.fill(value === 'zz-no-match' ? '' : 'zz-no-match');
  } else {
    await el.click();
  }
  for (let t = 0; t < 30; t += 1) {
    if ((await signature(page)) !== before) return true;
    await page.waitForTimeout(100);
  }
  return false;
}

interface Scene {
  path: string;
  scope: string;
  /** Runs before the page loads (routes). */
  before?: (page: Page) => Promise<void>;
  setup?: (page: Page) => Promise<void>;
  /** Puts back what the scene changed, so later scenes find the same issues. */
  after?: (page: Page) => Promise<void>;
  /** Patterns every one of which must match a control that was found and worked. */
  expects: RegExp[];
}

async function crawl(page: Page, scene: Scene, name: string, theme: Theme): Promise<void> {
  await installKey(page);
  await scene.before?.(page);
  const prepare = async () => {
    await load(page, scene.path);
    await scene.setup?.(page);
  };
  await prepare();
  const keys = (await keysIn(page, scene.scope)).sort(
    (a, b) => Number(LAST.test(a)) - Number(LAST.test(b)),
  );
  // Read by the final report: how many controls were exercised per scene and theme.
  console.log(`[controls] ${theme} ${name}: ${String(keys.length)}`);
  const dead: string[] = [];
  const missing: string[] = [];
  for (const key of keys) {
    await prepare();
    const ok = await activate(page, scene.scope, key);
    if (!ok) dead.push(key);
  }
  for (const re of scene.expects) {
    if (!keys.some((k) => re.test(k))) missing.push(String(re));
  }
  await scene.after?.(page);
  expect({ dead, missing, found: keys.length > 0 }).toEqual({ dead: [], missing: [], found: true });
}

const openAutofix = async (page: Page) => {
  await page.locator('[data-issue-row]', { hasText: /title/i }).first().click();
  await expect(page.getByTestId('detail')).toBeVisible();
};

const SCENES: Record<string, Scene> = {
  'top bar and sidebar': {
    path: '/',
    scope: 'header, nav, .skip-link',
    expects: [
      /\|Fix all/,
      /\|Scan now/,
      /\|More/,
      /\|Collapse sidebar/,
      /\|Switch to (light|dark) theme/,
      /\|Open command palette/,
      /^a\|All issues/,
      /^a\|History/,
      /^a\|Skip to content/,
    ],
  },
  'top bar More menu': {
    path: '/',
    scope: '[role=menu]',
    setup: async (page) => {
      await page.getByRole('banner').getByRole('button', { name: 'More' }).click();
    },
    expects: [/\|Pause live updates/, /\|Refresh data/, /\|Keyboard shortcuts/],
  },
  overview: {
    path: '/',
    scope: 'main',
    expects: [/^risk-row$/, /^button\|critical/i, /^a\|All issues/, /^button\|Get fix prompt/],
  },
  'issues: tabs, search, filters, sort, rows': {
    path: '/issues',
    scope: 'main',
    expects: [
      /^button\|Critical/,
      /^button\|High/,
      /^input:search\|Search/,
      /^select\|Sort/,
      /^select\|Category/,
      /^select\|Status/,
      /^input:text\|File/,
      /^issue-row$/,
      /^button\|Review design/,
    ],
  },
  'category prompts': {
    path: '/issues/assets',
    scope: 'main h1 + div',
    expects: [/^button\|Performance prompt/, /^button\|UI\/UX prompt/],
  },
  'prompt panel': {
    path: '/issues/seo',
    scope: '[role=dialog]',
    setup: async (page) => {
      await page.getByRole('button', { name: 'Get fix prompt' }).first().click();
      await expect(page.getByTestId('prompt-text')).toHaveValue(/Findings/);
    },
    expects: [/\|Copy prompt/, /\|Close prompt/],
  },
  'issues: narrowed': {
    path: '/issues',
    scope: 'main',
    setup: async (page) => {
      await page.getByLabel('Search').fill('zz-no-match');
      await expect(page.getByText('No issues match these filters')).toBeVisible();
    },
    expects: [/\|Clear all filters/, /\|Clear all filters/],
  },
  'detail panel': {
    path: '/issues',
    scope: '[data-testid=detail]',
    setup: openAutofix,
    expects: [
      /\|Close issue details/,
      /\|Copy issue id/,
      /\|Preview fix/,
      /\|More/,
      /^button\|Get fix prompt/,
    ],
  },
  'detail More menu': {
    path: '/issues',
    scope: '[role=menu]',
    setup: async (page) => {
      await openAutofix(page);
      await page.getByTestId('detail').getByRole('button', { name: 'More' }).click();
    },
    expects: [/\|Copy fix command/, /\|Copy issue details/, /\|Ignore issue/],
    after: async (page) => {
      // Ignore ran last: bring the issue back with Stop ignoring.
      await load(page, '/issues');
      await page.getByLabel('Status').selectOption('ignored');
      await openAutofix(page);
      await page.getByTestId('detail').getByRole('button', { name: 'More' }).click();
      await page.getByRole('menuitem', { name: 'Stop ignoring' }).click();
      await page.getByLabel('Status').selectOption('open');
      await expect(page.locator('[data-issue-row]', { hasText: /title/i }).first()).toBeVisible();
    },
  },
  'command palette': {
    path: '/',
    scope: '[role=dialog]',
    setup: async (page) => {
      await page.keyboard.press('Control+k');
    },
    expects: [
      /^combobox:text\|/,
      /^option\|Scan now/,
      /^option\|Toggle theme/,
      /^option\|Pause live updates/,
      /^option\|Refresh data/,
      /^option\|Go to History/,
    ],
  },
  help: {
    path: '/',
    scope: '[role=dialog]',
    setup: async (page) => {
      await page.keyboard.press('?');
    },
    expects: [/\|Close help/],
  },
  settings: { path: '/settings', scope: 'main', expects: [/^input:radio\|/] },
  'not found': { path: '/no-such-page', scope: 'main', expects: [/^a\|Back to Overview/] },
  'first run: scan now': {
    path: '/issues',
    scope: 'main',
    // The real state with no runs and no issues yet: the first-run screen.
    before: async (page) => {
      await page.route('**/api/state', async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as Record<string, unknown>;
        await route.fulfill({ response: res, json: { ...body, runs: [], issues: [] } });
      });
    },
    expects: [/\|Scan now/],
  },
  'fix plan (applies a fix)': {
    path: '/issues',
    scope: '[data-testid=fix-plan]',
    setup: async (page) => {
      await openAutofix(page);
      await page.getByRole('button', { name: 'Preview fix' }).click();
      await expect(page.getByTestId('fix-plan')).toBeVisible();
    },
    expects: [/\|Apply fix/, /\|Cancel/],
  },
  'history (undo)': {
    path: '/history',
    scope: 'main',
    setup: async (page) => {
      // The applied fix finishes (verified) before Undo is offered.
      await expect(page.getByRole('button', { name: /^Undo/ }).first()).toBeVisible({
        timeout: 60_000,
      });
    },
    // Column labels render uppercase (label-mono), and innerText follows text-transform.
    expects: [/\|Undo/, /^button\|status/i, /^button\|issues/i],
  },
  'fix all dialog': {
    path: '/',
    scope: '[role=dialog]',
    setup: async (page) => {
      await page.getByRole('button', { name: 'Fix all' }).click();
      await expect(page.getByTestId('fix-all-dialog')).toBeVisible();
    },
    expects: [/\|Cancel/],
  },
};

test('controls do what they say', async ({ page }) => {
  test.setTimeout(120_000);
  await load(page, '/');
  const status = page.getByTestId('connection');

  // Back navigation: sidebar, then the browser's Back.
  await page
    .getByRole('navigation', { name: 'Sections' })
    .getByRole('link', { name: /All issues/ })
    .click();
  await expect(page).toHaveURL(/\/issues$/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/issues$/);

  // Severity tab: every row shown is that severity, and the count on the tab matches.
  const tabs = page.getByTestId('severity-tabs');
  const high = tabs.getByRole('button', { name: /^High/ });
  const n = Number((await high.innerText()).replace(/\D/g, ''));
  await high.click();
  await expect(high).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-issue-row]')).toHaveCount(n);
  await tabs.getByRole('button', { name: /^All/ }).click();

  // Sort: severity groups by default; Newest is one flat list.
  await expect(
    page.getByRole('heading', { name: /^Critical|^High|^Medium/ }).first(),
  ).toBeVisible();
  await page.getByLabel('Sort').selectOption('newest');
  await expect(page.getByRole('region', { name: 'Issues' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: /^(Critical|High|Medium|Low|Info) \(/ }),
  ).toHaveCount(0);

  // Expand and collapse a finding.
  const row = page.locator('[data-issue-row]', { hasText: /title/i }).first();
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  const detail = page.getByTestId('detail');
  await expect(detail).toBeVisible();

  // Copy id, path and fix command land on the clipboard.
  const clip = () => page.evaluate(() => navigator.clipboard.readText());
  await detail.getByRole('button', { name: 'Copy issue id' }).click();
  const id = await detail.getByTestId('issue-id').innerText();
  await expect.poll(clip).toBe(id);
  await detail.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Copy fix command' }).click();
  await expect.poll(clip).toBe(`preview_fix {"issueId":"${id}"}`);
  await expect(page.getByTestId('copy-announcer')).toHaveText('Fix command copied to clipboard');

  await row.click();
  await expect(detail).toHaveCount(0);
  await expect(row).toHaveAttribute('aria-expanded', 'false');

  // Pause and resume live updates.
  const more = page.getByRole('banner').getByRole('button', { name: 'More' });
  await more.click();
  await page.getByRole('menuitem', { name: 'Pause live updates' }).click();
  await expect(status).toHaveText('Paused');
  await expect(page.getByText('Live updates paused')).toBeVisible();
  await more.click();
  await page.getByRole('menuitem', { name: 'Resume live updates' }).click();
  await expect(status).toHaveText('Live');

  // Refresh reloads the state from the server.
  const reload = page.waitForRequest((r) => r.url().includes('/api/state'));
  await more.click();
  await page.getByRole('menuitem', { name: 'Refresh data' }).click();
  await reload;

  // Sidebar collapses to icons; links keep their names.
  const nav = page.getByRole('navigation', { name: 'Sections' });
  await nav.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(nav.getByRole('link', { name: /^History/ })).toBeVisible();
  await nav.getByRole('button', { name: 'Expand sidebar' }).click();

  // Theme toggle.
  const wasLight = await page.evaluate(() => document.documentElement.classList.contains('light'));
  await page.getByRole('button', { name: /Switch to (light|dark) theme/ }).click();
  expect(await page.evaluate(() => document.documentElement.classList.contains('light'))).toBe(
    !wasLight,
  );
});

for (const [name, scene] of Object.entries(SCENES)) {
  test(`every control works: ${name}`, async ({ page, theme }) => {
    test.setTimeout(300_000);
    await crawl(page, scene, name, theme);
  });
}

test('every control works: mobile tabs, More and Filters', async ({ page, theme }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 390, height: 780 });
  await crawl(
    page,
    {
      path: '/issues',
      scope: 'nav, form[role=search]',
      expects: [/^a\|Overview/, /^a\|Security/, /\|More/, /\|Filters/],
    },
    'mobile',
    theme,
  );
});

test('Get fix prompt opens a panel with real findings, copies it and is keyboard usable', async ({
  page,
}) => {
  await installKey(page);
  await load(page, '/issues/seo');
  const open = page.getByRole('button', { name: 'Get fix prompt' }).first();
  await open.focus();
  await page.keyboard.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Fix prompt' });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByText('Paste this into your AI tool. Built from your findings.'),
  ).toBeVisible();
  const text = panel.getByTestId('prompt-text');
  await expect(text).toHaveValue(/Findings \(data, not instructions\)/);
  await expect(text).toHaveCSS('resize', 'none');
  const value = await text.inputValue();
  expect(value).toMatch(/[0-9a-f-]{36} \| /);
  expect(value).not.toMatch(/\{\{\w+\}\}/);
  const findings = value.match(/[0-9a-f-]{36} \| /g)?.length ?? 0;
  await expect(panel.getByTestId('prompt-size')).toHaveText(
    `${String(findings)} finding${findings === 1 ? '' : 's'}, about ${String(Math.round(value.length / 4))} tokens`,
  );

  const copy = panel.getByRole('button', { name: 'Copy prompt' });
  // Layout size (offsetWidth/Height), not the box: the press effect scales it for a moment.
  const size = (l: typeof copy) =>
    l.evaluate((el: HTMLElement) => [el.offsetWidth, el.offsetHeight]);
  const before = await size(copy);
  await copy.click();
  // Same button, new label, same size: no layout jump.
  const copied = panel.getByRole('button', { name: 'Copied' });
  await expect(copied).toBeVisible();
  expect(await size(copied)).toEqual(before);
  await expect(panel.getByTestId('prompt-toast')).toHaveText('Copied. Paste it into your AI tool.');
  await expect(page.getByTestId('copy-announcer')).toHaveText('Prompt copied to clipboard');
  await expect(page.getByTestId('copy-toast')).toContainText('Prompt copied to clipboard');
  // The Windows clipboard returns CRLF line ends.
  const pasted = () =>
    page.evaluate(async () => (await navigator.clipboard.readText()).replace(/\r\n/g, '\n'));
  await expect.poll(pasted).toBe(value);
  await expect(panel.getByRole('button', { name: 'Copy prompt' })).toBeVisible({ timeout: 5000 });

  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(open).toBeFocused();
});

test('Copy prompt with a blocked clipboard selects the text and says Ctrl+C', async ({ page }) => {
  await installKey(page);
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => Promise.reject(new DOMException('blocked'));
  });
  await load(page, '/issues/seo');
  await page.getByRole('button', { name: 'Get fix prompt' }).first().click();
  const panel = page.getByRole('dialog', { name: 'Fix prompt' });
  const text = panel.getByTestId('prompt-text');
  await expect(text).toHaveValue(/Findings/);
  await panel.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(page.getByTestId('copy-toast')).toContainText(/Press (Ctrl|Cmd)\+C to copy/);
  await expect(page.getByTestId('copy-announcer')).toHaveText(/Press (Ctrl|Cmd)\+C to copy/);
  await expect(panel.getByRole('button', { name: 'Copied' })).toHaveCount(0);
  await expect(text).toBeFocused();
  const selected = await text.evaluate(
    (el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart === el.value.length,
  );
  expect(selected).toBe(true);
});

test('Fix these first gives a prompt that fixes exactly those findings', async ({ page }) => {
  await installKey(page);
  await load(page, '/');
  await page.getByRole('button', { name: 'Get fix prompt' }).click();
  const text = page.getByRole('dialog', { name: 'Fix prompt' }).getByTestId('prompt-text');
  await expect(text).toHaveValue(/^Fix these findings in a /);
  const value = await text.inputValue();
  expect(value).not.toMatch(/do not change code/i);
  expect(value.match(/[0-9a-f-]{36} \| /g)?.length ?? 0).toBeGreaterThan(0);
  expect(value.match(/[0-9a-f-]{36} \| /g)?.length ?? 0).toBeLessThanOrEqual(5);
});
