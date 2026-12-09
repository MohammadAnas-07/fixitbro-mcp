import type { Issue } from '@fixitbro/shared/wire';
import type { Locator } from '@playwright/test';
import { startSeededApp, type E2eApp } from './app.js';
import { expect, test, type Page } from './theme.js';

// A panel's footer takes its own space: scrolled to the bottom, the last line of the body ends at
// or above the footer's top edge, never under it.

let e2e: E2eApp;
test.beforeAll(async () => {
  e2e = await startSeededApp();
});
test.afterAll(async () => {
  await e2e.close();
});

test.describe.configure({ mode: 'serial' });

const WIDTHS = [360, 768, 1280] as const;
const HEIGHTS = [600, 900] as const;

function textLength(i: Issue): number {
  return [
    i.title,
    i.evidence_redacted,
    i.prod_risk,
    i.fix_hint,
    i.suggestion?.cause ?? '',
    i.suggestion?.diff ?? '',
  ].join('').length;
}

function mostText(): Issue {
  const issues = e2e.app.session.store.listIssues().filter((i) => i.status === 'found');
  const top = issues.sort((a, b) => textLength(b) - textLength(a))[0];
  if (top === undefined) throw new Error('seed has no found issues');
  return top;
}

interface Edges {
  /** Lowest line of text in the body (a nested scroller counts as its own box). */
  text: number;
  footerTop: number;
  footerBottom: number;
  viewport: number;
}

/** Scrolls `body` to its end once animations settle, then measures its last line and the footer. */
async function edges(body: Locator, footer: Locator): Promise<Edges> {
  // Lazy parts (the diff view) load behind a skeleton; measure the final layout.
  await expect(body.locator('.skeleton')).toHaveCount(0);
  await body.evaluate(async (el) => {
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished),
    );
    el.scrollTop = el.scrollHeight;
  });
  return footer.evaluate(
    (foot, bodyEl) => {
      if (!(bodyEl instanceof HTMLElement)) throw new Error('no panel body');
      const scrollsItself = (n: Element) =>
        n !== bodyEl &&
        n.scrollHeight > n.clientHeight &&
        getComputedStyle(n).overflowY !== 'visible';
      let text = -Infinity;
      const walker = document.createTreeWalker(bodyEl, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.textContent?.trim() === '' || foot.contains(node)) continue;
        const parent = node.parentElement;
        // Screen reader text is positioned out of the layout; it has no visible line.
        if (parent === null || parent.getClientRects().length === 0 || parent.closest('.sr-only')) {
          continue;
        }
        // Overflowed lines of an inner scroller (evidence, diff) sit below it but are not shown.
        let scroller: Element | null = parent;
        while (scroller !== null && scroller !== bodyEl && !scrollsItself(scroller)) {
          scroller = scroller.parentElement;
        }
        if (scroller !== null && scroller !== bodyEl) {
          text = Math.max(text, scroller.getBoundingClientRect().bottom);
          continue;
        }
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const r of range.getClientRects()) text = Math.max(text, r.bottom);
      }
      for (const ta of bodyEl.querySelectorAll('textarea')) {
        text = Math.max(text, ta.getBoundingClientRect().bottom);
      }
      const box = foot.getBoundingClientRect();
      return { text, footerTop: box.top, footerBottom: box.bottom, viewport: innerHeight };
    },
    await body.elementHandle(),
  );
}

function expectClear(e: Edges): void {
  expect(e.text).toBeGreaterThan(-Infinity);
  expect(e.text).toBeLessThanOrEqual(e.footerTop);
  expect(e.footerBottom).toBeLessThanOrEqual(e.viewport);
}

async function openIssue(page: Page, id: string): Promise<void> {
  const url = new URL(e2e.url);
  url.pathname = '/issues';
  await page.goto(url.toString());
  await expect(page.getByTestId('connection')).toHaveText('Live');
  await page.locator(`[data-issue-row="${id}"]`).click();
  await expect(page.getByTestId('detail')).toBeVisible();
}

for (const width of WIDTHS) {
  for (const height of HEIGHTS) {
    test(`${String(width)}x${String(height)}: footers never cover the last line of a panel`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await openIssue(page, mostText().id);

      expectClear(await edges(page.getByTestId('detail-body'), page.getByTestId('detail-footer')));

      await page.getByTestId('detail').getByRole('button', { name: 'Get fix prompt' }).click();
      await expect(page.getByTestId('prompt-size')).toBeVisible();
      expectClear(await edges(page.getByTestId('prompt-body'), page.getByTestId('prompt-footer')));
    });
  }
}
