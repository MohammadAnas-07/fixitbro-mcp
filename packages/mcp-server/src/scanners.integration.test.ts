import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, unwrap, type Harness } from './test-helpers.js';

// Real Chromium against the fixture apps (spawned through DEV_COMMAND).

interface Item {
  id: string;
  severity: string;
  category: string;
  title: string;
  evidence: string;
  fix_kind: string;
  fix_hint: string;
  prod_risk: string;
}
interface ScanOut {
  run_id: string;
  total: number;
  issues: Item[] | { items: Item[]; more: string };
  notes?: string[];
}
interface FullOut {
  run_id: string;
  total: number;
  duration_ms: number;
  by_severity: { severity: string; count: number }[];
  by_category: { category: string; count: number }[];
  top: Item[];
  notes?: string[];
}

const items = (out: ScanOut): Item[] => (Array.isArray(out.issues) ? out.issues : out.issues.items);

// Same derivation as tests/fixtures/broken-app/server.js: fake values, never committed as literals.
const fake = (label: string, n: number) =>
  createHash('sha256').update(`fixitbro-fixture-${label}`).digest('hex').slice(0, n);
const RAW_SECRETS = [
  ['sk', 'live', fake('stripe', 24)].join('_'),
  fake('stripe', 24),
  fake('session', 32),
  fake('sid', 24),
  fake('sig', 32),
];

function gitInit(root: string): void {
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', ...args], {
      cwd: root,
      stdio: 'ignore',
    });
  git('init', '-q');
  git('add', '-A');
}

describe('scanners against the broken fixture app', () => {
  let h: Harness;
  const outputs: string[] = [];
  const scan = async (tool: string, args: Record<string, unknown> = {}) => {
    const res = await h.call(tool, args);
    expect(res.isError, res.text).toBe(false);
    outputs.push(res.text);
    return res.json as ScanOut;
  };

  beforeAll(async () => {
    h = await startHarness();
    gitInit(h.root);
  }, 60_000);
  afterAll(async () => {
    await h.close();
  });

  it('run_full_scan (cold: browser launch + first load) returns counts, top 10 and a run id within 20 s', async () => {
    const started = Date.now();
    const res = await h.call('run_full_scan');
    const elapsed = Date.now() - started;
    outputs.push(res.text);
    const out = res.json as FullOut;
    process.stderr.write(`run_full_scan cold: ${String(elapsed)} ms
`);
    expect(elapsed).toBeLessThan(20_000);
    expect(out.run_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(out.top).toHaveLength(10);
    expect(out.top[0]?.severity).toBe('critical');
    expect(out.by_severity.reduce((n, s) => n + s.count, 0)).toBe(out.total);
    expect(out.by_category.map((c) => c.category)).toEqual(
      expect.arrayContaining(['secret', 'exposure', 'header', 'seo', 'asset', 'dev_prod']),
    );
    // Dependencies are opt-in: not part of the full scan.
    expect(out.by_category.map((c) => c.category)).not.toContain('dependency');
  }, 30_000);

  it('scan_security finds the leaked key, the stored token, /.env, the source map, CORS, cookie flags and dev leftovers', async () => {
    const found = items(await scan('scan_security'));
    const byTitle = new Map(found.map((i) => [i.title, i]));

    const leaked = byTitle.get('Stripe secret key exposed in JS bundle (/assets/bundle.js)');
    expect(leaked).toMatchObject({ severity: 'critical', category: 'secret', fix_kind: 'manual' });
    expect(leaked?.fix_hint).toMatch(/rotate this key first/i);

    const stored = found.find((i) => i.title.includes('localStorage'));
    expect(stored).toMatchObject({ severity: 'high' });
    expect(stored?.fix_hint).toMatch(/move to HttpOnly Secure SameSite cookie/i);

    expect(byTitle.get('Environment file served at /.env')).toMatchObject({ severity: 'critical' });
    expect(
      found.some((i) => i.title.startsWith('Source map served') || i.title.includes('.map')),
    ).toBe(true);
    expect(byTitle.get('CORS allows any origin with credentials on /api/public')).toMatchObject({
      severity: 'high',
    });
    expect(byTitle.get('Cookie "sid" is set without HttpOnly')).toBeDefined();
    expect(byTitle.get('Cookie "sid" is set without Secure')).toMatchObject({ severity: 'low' });
    expect(byTitle.get('No Content-Security-Policy header')).toBeDefined();
    expect(byTitle.get('debugger statement in /assets/bundle.js')).toBeDefined();
    expect(found.some((i) => i.title.startsWith('Hardcoded localhost URL'))).toBe(true);
    // Project files: the fixture has no .gitignore.
    expect(byTitle.get('No .gitignore: .env files can be committed')).toBeDefined();

    for (const i of found) {
      expect(['autofix', 'assisted', 'manual']).toContain(i.fix_kind);
      expect(i.fix_hint.length).toBeGreaterThan(0);
      expect(i.prod_risk.length).toBeGreaterThan(0);
    }
  }, 30_000);

  it('scan_seo finds the missing title, meta, canonical and the noindex', async () => {
    const titles = items(await scan('scan_seo')).map((i) => i.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Page has no <title>',
        'No meta description',
        'No canonical link',
        'Page is marked noindex (meta robots)',
      ]),
    );
  }, 30_000);

  it('check_if_fixed re-runs the scanner behind a scan issue', async () => {
    const out = await scan('scan_seo');
    const canonical = items(out).find((i) => i.title === 'No canonical link');
    expect(canonical).toBeDefined();
    const res = await h.call('check_if_fixed', { issueId: canonical?.id });
    expect(res.json).toMatchObject({
      checked: [expect.objectContaining({ id: canonical?.id, result: 'still broken' })],
    });
  }, 30_000);

  it('check_if_fixed keeps an offline dependency issue broken (re-checked, not assumed fixed)', async () => {
    const out = await scan('scan_dependencies');
    const lockfile = items(out).find((i) => i.title.startsWith('No lockfile'));
    expect(lockfile).toBeDefined();
    const res = await h.call('check_if_fixed', { issueId: lockfile?.id });
    expect(res.json).toMatchObject({
      checked: [expect.objectContaining({ id: lockfile?.id, result: 'still broken' })],
    });
  }, 30_000);

  it('scan_assets finds the broken image, the missing alt and the huge image', async () => {
    const titles = items(await scan('scan_assets')).map((i) => i.title);
    expect(titles).toEqual(
      expect.arrayContaining([
        'Broken image: /missing-logo.png',
        'Image without alt text: /hero.bmp',
        'Oversized image: /hero.bmp',
        'Image without width/height: /hero.bmp',
      ]),
    );
  }, 30_000);

  it('scan_dependencies skips the network audit without opt-in', async () => {
    const out = await scan('scan_dependencies', { confirm: true });
    expect(out.notes?.join(' ')).toMatch(/skipped, opt-in/);
    expect(items(out).map((i) => i.title)).toContain(
      'No lockfile (package-lock.json / pnpm-lock.yaml / yarn.lock)',
    );
  }, 30_000);

  it('never leaks a raw fixture secret into tool output, .fixitbro/ files or logs', () => {
    const stored = readdirSync(join(h.root, '.fixitbro'))
      .filter((f) => f.endsWith('.json'))
      .map((f) => readFileSync(join(h.root, '.fixitbro', f), 'utf8'));
    expect(stored.length).toBeGreaterThan(0);
    const everything = [...outputs, ...stored, ...h.logLines].join('\n');
    for (const secret of RAW_SECRETS) expect(everything).not.toContain(secret);
  });

  it('keeps titles, hints, prod risk and notes readable (no masking by the output redactor)', () => {
    const parsed = outputs.map((o) => unwrap(JSON.parse(o)) as Partial<ScanOut & FullOut>);
    const all = parsed.flatMap((out) =>
      out.issues === undefined ? (out.top ?? []) : items(out as ScanOut),
    );
    expect(all.length).toBeGreaterThan(0);
    const texts = [
      ...all.flatMap((i) => [i.title, i.fix_hint, i.prod_risk]),
      ...parsed.flatMap((out) => out.notes ?? []),
    ];
    for (const text of texts) expect(text).not.toMatch(/\[REDACTED\]|\*{4}/);
  });
});

describe('scanners against the clean fixture app (false-positive guard)', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness('clean-app');
    gitInit(h.root);
  }, 60_000);
  afterAll(async () => {
    await h.close();
  });

  it('run_full_scan reports no High or Critical issue', async () => {
    const res = await h.call('run_full_scan');
    expect(res.isError, res.text).toBe(false);
    const out = res.json as FullOut;
    const serious = out.top.filter((i) => i.severity === 'critical' || i.severity === 'high');
    expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
    expect(out.notes ?? []).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/scanner .* failed/i)]),
    );
  }, 30_000);
});
