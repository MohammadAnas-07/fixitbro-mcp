import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Issue } from '@fixitbro/shared';
import type { CDPSession, Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { parseRows, startHarness, type Harness } from './test-helpers.js';

/**
 * A real Vite + React dev server (tests/fixtures/vite-app, copied to the gitignored .tmp/) with
 * planted bugs. Checks every planted bug is found, nothing Vite does by design is reported, and
 * fix_all fixes what it safely can and leaves the rest with a reason.
 */
const fake = (label: string, n: number) =>
  createHash('sha256').update(`fixitbro-fixture-${label}`).digest('hex').slice(0, n);

let h: Harness;
const issues = (): Issue[] => h.app.session.store.listIssues();
const rule = (i: Issue) => `${String(i.details['scanner'])}/${String(i.details['rule'])}`;

// Cold Vite on a Windows CI runner can take far longer to answer than locally.
// Skipped on Windows CI only: there the copied fixture cannot resolve node_modules/vite/bin/vite.js
// through its junction, so the dev command exits with code 1. They pass locally on Windows.
const WIN_CI = process.platform === 'win32' && Boolean(process.env['CI']);
const READY_MS = WIN_CI ? 90_000 : 30_000;
let readiness = 'not checked';

/** Polls the dev server until it answers any HTTP response, or the timeout passes. */
async function waitForTarget(url: string, timeoutMs: number): Promise<string> {
  const start = Date.now();
  let last = 'no attempt';
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      return `ready after ${String(Date.now() - start)} ms (HTTP ${String(res.status)})`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return `not ready after ${String(timeoutMs)} ms (last error: ${last})`;
}

/** Waits until Vite logs "server restarted" for every "restarting server" (or the timeout). */
async function waitForRestart(timeoutMs: number): Promise<void> {
  const count = (re: RegExp) => h.app.session.logs.all().filter((l) => re.test(l.text)).length;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const restarting = count(/restarting server/);
    if (restarting > 0 && count(/server restarted/) >= restarting) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** What the browser saw, recorded from the moment FixItBro opens its page. */
const seen = {
  console: [] as string[],
  pageErrors: [] as string[],
  navigations: [] as string[],
  scripts: [] as string[],
  failed: [] as string[],
};
let watched: Page | null = null;

function note(list: string[], line: string): void {
  if (list.length < 200) list.push(`${new Date().toISOString().slice(11, 23)} ${line}`);
}

function watchPage(page: Page): void {
  watched = page;
  page.on('console', (m) => {
    note(seen.console, `${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => {
    note(seen.pageErrors, e.message);
  });
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) note(seen.navigations, `navigated ${f.url()}`);
  });
  page.on('load', () => {
    note(seen.navigations, 'load');
  });
  page.on('response', (r) => {
    if (/\/src\/|\/@vite\/client|\/node_modules\/\.vite\//.test(r.url()))
      note(seen.scripts, `${String(r.status())} ${r.url()}`);
  });
  page.on('requestfailed', (r) => {
    note(seen.failed, `${r.url()} ${r.failure()?.errorText ?? ''}`);
  });
}

/** Test-only: see the page FixItBro opens, before its first load, without changing the product. */
function hookDriver(): void {
  type Hook = (cdp: CDPSession, page: Page) => Promise<void>;
  const driver = (h.app.session as unknown as { driver: { onSession: Hook } }).driver;
  const original = driver.onSession;
  driver.onSession = async (cdp, page) => {
    watchPage(page);
    await original(cdp, page);
  };
}

/** Why a test failed: dev server state and output, then everything the browser saw. */
async function printDiagnostics(): Promise<void> {
  const lines = h.app.session.logs.tail(30);
  const exit = h.app.session.logs
    .all()
    .map((l) => /dev command exited with code (\S+)/.exec(l.text)?.[1])
    .filter((c) => c !== undefined)
    .at(-1);
  const html =
    watched === null || watched.isClosed()
      ? '(no page)'
      : await watched.content().catch((e: unknown) => `(content failed: ${String(e)})`);
  const appLoaded = seen.scripts.some((l) => / 200 .*\/src\/App\.jsx/.test(l));
  const section = (title: string, list: string[]) => [
    `${title} (${String(list.length)}):`,
    ...list.map((l) => `  ${l}`),
  ];
  console.error(
    [
      `[vite-app diagnostics] target http://127.0.0.1:${String(h.port)}/: ${readiness}`,
      `dev command exit code: ${exit ?? 'still running'}`,
      'last 30 lines of dev command stdout/stderr:',
      ...lines.map((l) => `  [${l.stream}] ${l.text}`),
      ...section('console messages (all types)', seen.console),
      ...section('page errors', seen.pageErrors),
      ...section('navigations / loads', seen.navigations),
      ...section('app script responses', seen.scripts),
      ...section('failed requests', seen.failed),
      `App.jsx loaded: ${String(appLoaded)}`,
      `page HTML (first 500 chars): ${html.slice(0, 500)}`,
    ].join('\n'),
  );
}

beforeAll(async () => {
  h = await startHarness('vite-app');
  hookDriver();
  readiness = await waitForTarget(`http://127.0.0.1:${String(h.port)}/`, READY_MS);
  // Planted bug: a secret in a VITE_ variable (inlined into the bundle). Fake, built at runtime.
  writeFileSync(
    join(h.root, '.env.local'),
    `VITE_PAYMENTS_SECRET=${['sk', 'live', fake('vite', 24)].join('_')}\n`,
  );
  // Vite restarts its server when .env.local changes. A page loaded during the restart gets the
  // HTML but its module scripts fail (connection refused), so the app never runs. Wait it out.
  await waitForRestart(15_000);
  readiness = await waitForTarget(`http://127.0.0.1:${String(h.port)}/`, READY_MS);
}, READY_MS + 60_000);
beforeEach(({ onTestFailed }) => {
  onTestFailed(printDiagnostics);
});
afterAll(async () => {
  await h.close();
});

describe('vite-app: planted bugs on a real Vite + React dev server', () => {
  it.skipIf(WIN_CI)(
    'finds the console TypeError and the failing fetch',
    async () => {
      // The TypeError fires after the /api/profile round trip; on a busy machine (cold Vite deps,
      // parallel test files) that can land after the first wait window, so keep collecting.
      let consoleRes = await h.call('get_console_errors', { reload: true });
      for (let i = 0; i < 10 && !/TypeError[^"]*name/.test(consoleRes.text); i += 1)
        consoleRes = await h.call('get_console_errors', {});
      expect(consoleRes.isError, consoleRes.text).toBe(false);
      expect(consoleRes.text).toMatch(/TypeError[^"]*name/);
      const network = await h.call('get_network_errors', {});
      expect(network.text).toMatch(/\/api\/profile/);
      expect(network.text).toMatch(/500/);
    },
    60_000,
  );

  it.skipIf(WIN_CI)(
    'full scan finds the leaked key, missing alt and missing meta, and no Vite-by-design noise',
    async () => {
      const res = await h.call('run_full_scan', {});
      expect(res.isError, res.text).toBe(false);
      const found = issues().map(rule);
      expect(found).toEqual(
        expect.arrayContaining([
          'browser_secrets/stripe_secret',
          'assets/alt',
          'seo/description_missing',
        ]),
      );
      // Vite dev always serves source maps and package.json and prints the DevTools banner; an
      // SVG has no wasted pixels. None of these say anything about production.
      for (const fp of [
        'exposure/sourcemap',
        'exposure//package.json',
        'assets/oversized',
        'prod_risk/framework_dev_warning',
      ])
        expect(found).not.toContain(fp);
      expect(res.text).toMatch(/Vite dev server detected/);
      // The <img> is in JSX, not the HTML entry: the label must match what apply_fix can do.
      expect(issues().find((i) => rule(i) === 'assets/alt')?.fix_kind).toBe('assisted');
    },
    120_000,
  );

  it.skipIf(WIN_CI)(
    'fix_all fixes the meta tags and leaves the secret and the JSX alt with a reason',
    async () => {
      const secret = issues().find((i) => rule(i) === 'browser_secrets/stripe_secret');
      const alt = issues().find((i) => rule(i) === 'assets/alt');
      expect(secret && alt).toBeDefined();
      // Skipped issues: `- reason (N)` then example lines `  id | file | title`.
      const reasonOf = (text: string, id = '-') => {
        const all = text.split('\n');
        const at = all.findIndex((l) => l.startsWith(`  ${id} | `));
        return all.slice(0, Math.max(at, 0)).findLast((l) => l.startsWith('- ')) ?? '';
      };
      // Dry run, default detail: the JSX alt issue is listed by id with its reason.
      const dry = await h.call('fix_all');
      expect(dry.text).toContain(`  ${alt?.id ?? '-'} | `);
      expect(reasonOf(dry.text, alt?.id)).toMatch(/HTML entry/);
      expect(dry.text.length / 4).toBeLessThan(1500);
      // detail "full" lists every skipped item.
      const all = await h.call('fix_all', { detail: 'full' });
      const skippedIds = [...all.text.matchAll(/^ {2}([0-9a-f-]{36}) \| /gm)].map((m) => m[1]);
      const counts = [...all.text.matchAll(/^needs (?:a person|your edit .*): (\d+)$/gm)];
      expect(skippedIds).toHaveLength(counts.reduce((n, m) => n + Number(m[1]), 0));

      const res = await h.call('fix_all', { confirm: true });
      expect(res.isError, res.text).toBe(false);
      // Sections: fix rows (id | title | state), then "needs a person", then "needs your edit".
      const [fixes = '', rest = ''] = res.text.split(/^needs a person: \d+$/m);
      const [manual = '', needsEdit = ''] = rest.split(/^needs your edit .*$/m);
      const fixed = parseRows(fixes);
      expect(fixed.length).toBeGreaterThan(0);
      expect(fixed.filter((r) => r[2] !== 'done')).toEqual([]);
      expect(fixed.map((r) => r[1])).toContain('No meta description');
      expect(readFileSync(join(h.root, 'index.html'), 'utf8')).toMatch(/<meta name="description"/);
      expect(reasonOf(manual, secret?.id)).toMatch(/never auto-fixes a leaked secret/);
      expect(reasonOf(needsEdit, alt?.id)).toMatch(/HTML entry/);
      expect(fixed.map((r) => r[1])).not.toContain(alt?.title);
      expect(readFileSync(join(h.root, 'src', 'App.jsx'), 'utf8')).toContain(
        '<img src="/logo.svg"',
      );
    },
    180_000,
  );
});
