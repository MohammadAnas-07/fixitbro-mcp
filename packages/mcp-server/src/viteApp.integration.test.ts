import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Issue } from '@fixitbro/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './test-helpers.js';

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

beforeAll(async () => {
  h = await startHarness('vite-app');
  // Planted bug: a secret in a VITE_ variable (inlined into the bundle). Fake, built at runtime.
  writeFileSync(
    join(h.root, '.env.local'),
    `VITE_PAYMENTS_SECRET=${['sk', 'live', fake('vite', 24)].join('_')}\n`,
  );
}, 120_000);
afterAll(async () => {
  await h.close();
});

describe('vite-app: planted bugs on a real Vite + React dev server', () => {
  it('finds the console TypeError and the failing fetch', async () => {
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
  }, 60_000);

  it('full scan finds the leaked key, missing alt and missing meta, and no Vite-by-design noise', async () => {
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
  }, 120_000);

  it('fix_all fixes the meta tags and leaves the secret and the JSX alt with a reason', async () => {
    const res = await h.call('fix_all', { confirm: true });
    expect(res.isError, res.text).toBe(false);
    const out = res.json as {
      fixed: { title: string; status: string }[];
      needs_manual: { title: string; reason: string }[];
      needs_ai_patch: { title: string; reason: string }[];
      failed: unknown[];
    };
    expect(out.failed).toEqual([]);
    expect(out.fixed.map((f) => f.title)).toContain('No meta description');
    expect(out.fixed.every((f) => f.status === 'verified')).toBe(true);
    expect(readFileSync(join(h.root, 'index.html'), 'utf8')).toMatch(/<meta name="description"/);
    const manual = out.needs_manual.find((m) => /Stripe secret/.test(m.title));
    expect(manual?.reason).toMatch(/never auto-fixes a leaked secret/);
    const alt = out.needs_ai_patch.find((m) => /without alt/.test(m.title));
    expect(alt?.reason).toMatch(/HTML entry/);
    expect(readFileSync(join(h.root, 'src', 'App.jsx'), 'utf8')).toContain('<img src="/logo.svg"');
  }, 180_000);
});
