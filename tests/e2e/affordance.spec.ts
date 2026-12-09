import { startSeededApp, type E2eApp } from './app.js';
import { expect, test, type Page } from './theme.js';

// docs/design.md, Buttons: every clickable thing is a real button or link, shows a container or an
// underline, and has a pointer cursor. One check per page, in both themes. The one exemption: items
// inside a <nav> may have no border if they fill on hover or show a filled active state.

let e2e: E2eApp;
test.beforeAll(async () => {
  e2e = await startSeededApp();
});
test.afterAll(async () => {
  await e2e.close();
});

async function open(page: Page, path: string): Promise<void> {
  const url = new URL(e2e.url);
  url.pathname = path;
  await page.goto(url.toString());
  await expect(page.getByTestId('connection')).toHaveText('Live');
}

const CANDIDATE = 'data-nav-candidate';

/**
 * Every visible clickable element that breaks the rule, as "tag|name: problem". A borderless item
 * inside a <nav> is not reported here: it is marked as a candidate for the hover check below.
 */
function offenders(page: Page): Promise<string[]> {
  return page.evaluate((candidate) => {
    const clickProps = ['onClick', 'onMouseDown', 'onMouseUp', 'onPointerDown', 'onPointerUp'];
    const hasClick = (el: Element) => {
      const key = Object.keys(el).find((k) => k.startsWith('__reactProps$'));
      if (key === undefined) return false;
      const props = (el as unknown as Record<string, Record<string, unknown>>)[key] ?? {};
      return clickProps.some((p) => typeof props[p] === 'function');
    };
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      // The skip link waits off screen until it is focused.
      return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0;
    };
    const opaque = (color: string) => color !== 'transparent' && !/,\s*0\)$/.test(color);
    const underlined = (el: Element) =>
      [el, ...el.querySelectorAll('*')].some((e) =>
        getComputedStyle(e).textDecorationLine.includes('underline'),
      );
    const affordance = (el: Element) => {
      const s = getComputedStyle(el);
      const border = parseFloat(s.borderTopWidth) > 0 && opaque(s.borderTopColor);
      return border || opaque(s.backgroundColor) || underlined(el);
    };

    const all = [...document.querySelectorAll('body *')];
    const clickable = new Set([
      ...all.filter(hasClick),
      ...document.querySelectorAll('button, a[href]'),
    ]);
    const bad: string[] = [];
    for (const el of clickable) {
      if (!visible(el)) continue;
      const name = (el.getAttribute('aria-label') ?? (el as HTMLElement).innerText)
        .trim()
        .slice(0, 40);
      const tag = el.tagName.toLowerCase();
      const real = el instanceof HTMLButtonElement || (el instanceof HTMLAnchorElement && el.href);
      if (!real) bad.push(`${tag}|${name}: click handler on a non-button`);
      if (!affordance(el)) {
        if (el.closest('nav') === null) bad.push(`${tag}|${name}: no border, fill or underline`);
        else el.setAttribute(candidate, name);
      }
      const disabled = el instanceof HTMLButtonElement && el.disabled;
      const cursor = getComputedStyle(el).cursor;
      if (cursor !== (disabled ? 'not-allowed' : 'pointer'))
        bad.push(`${tag}|${name}: cursor ${cursor}`);
    }
    return bad;
  }, CANDIDATE);
}

/** Nav items without a border or active fill must fill on hover. */
async function navWithoutHoverFill(page: Page): Promise<string[]> {
  const bad: string[] = [];
  const items = page.locator(`[${CANDIDATE}]`);
  for (const item of await items.all()) {
    await item.hover();
    const filled = await expect
      .poll(() =>
        item.evaluate((el) => {
          const bg = getComputedStyle(el).backgroundColor;
          return bg !== 'transparent' && !/,\s*0\)$/.test(bg);
        }),
      )
      .toBe(true)
      .then(
        () => true,
        () => false,
      );
    if (!filled) bad.push(`nav|${String(await item.getAttribute(CANDIDATE))}: no hover fill`);
  }
  return bad;
}

const PAGES: Record<string, { path: string; ready: (page: Page) => Promise<void> }> = {
  overview: {
    path: '/',
    ready: async (page) => {
      await expect(page.getByTestId('health')).toBeVisible();
    },
  },
  'issues with the detail panel': {
    path: '/issues',
    ready: async (page) => {
      await page.locator('[data-issue-row]', { hasText: "reading 'name'" }).first().click();
      await expect(page.getByTestId('detail')).toBeVisible();
    },
  },
  history: {
    path: '/history',
    ready: async (page) => {
      await expect(page.getByRole('table', { name: 'Scans' })).toBeVisible();
      await page.locator('[data-run-row] button').first().click();
    },
  },
  settings: {
    path: '/settings',
    ready: async (page) => {
      await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    },
  },
  'not found': {
    path: '/no-such-page',
    ready: async (page) => {
      await expect(page.getByRole('main').getByRole('link').first()).toBeVisible();
    },
  },
};

for (const [name, { path, ready }] of Object.entries(PAGES)) {
  test(`${name}: every clickable thing is a button or link and looks clickable`, async ({
    page,
  }) => {
    await open(page, path);
    await ready(page);
    expect(await offenders(page)).toEqual([]);
    expect(await navWithoutHoverFill(page)).toEqual([]);
  });
}
