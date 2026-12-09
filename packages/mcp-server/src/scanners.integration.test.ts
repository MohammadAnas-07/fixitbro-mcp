import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseScan, startHarness, type Harness, type Row } from './test-helpers.js';

// Real Chromium against the fixture apps (spawned through DEV_COMMAND).

interface ScanOut {
  total: number;
  rows: Row[];
  notes: string[];
}

const notesOf = (text: string): string[] =>
  text
    .split('\n')
    .filter((l) => l.startsWith('note: '))
    .map((l) => l.slice(6));
const items = (out: ScanOut): Row[] => out.rows;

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
  /** Full detail, every row: the scanner tests check each finding. */
  const scan = async (tool: string, args: Record<string, unknown> = {}): Promise<ScanOut> => {
    const res = await h.call(tool, { detail: 'full', limit: 50, ...args });
    expect(res.isError, res.text).toBe(false);
    outputs.push(res.text);
    return { ...parseScan(res.text), notes: notesOf(res.text) };
  };

  beforeAll(async () => {
    h = await startHarness();
    gitInit(h.root);
  }, 60_000);
  afterAll(async () => {
    await h.close();
  });

  it('run_full_scan (cold: browser launch + first load) returns score, counts and the top 5 within 20 s', async () => {
    const started = Date.now();
    const res = await h.call('run_full_scan');
    const elapsed = Date.now() - started;
    outputs.push(res.text);
    const out = parseScan(res.text);
    process.stderr.write(`run_full_scan cold: ${String(elapsed)} ms
`);
    expect(elapsed).toBeLessThan(20_000);
    expect(res.text).toMatch(/^run [0-9a-f]{8} \| score \d+\/100 \| \d+ issues: critical \d+/m);
    expect(out.rows).toHaveLength(5);
    expect(out.rows[0]?.severity).toBe('critical');
    const counts = /issues: (.*)$/m.exec(res.text)?.[1] ?? '';
    const sum = [...counts.matchAll(/\d+/g)].reduce((n, m) => n + Number(m[0]), 0);
    expect(sum).toBe(out.total);
    // detail "full" with no limit: every finding (up to 50) with its category.
    const full = parseScan((await h.call('run_full_scan', { detail: 'full' })).text);
    expect(full.rows).toHaveLength(Math.min(out.total, 50));
    expect(full.rows.map((i) => i.type)).toEqual(
      expect.arrayContaining(['secret', 'exposure', 'header', 'seo', 'asset', 'dev_prod']),
    );
    // Dependencies are opt-in: not part of the full scan.
    expect(full.rows.map((i) => i.type)).not.toContain('dependency');
  }, 30_000);

  it('scan_security finds the leaked key, the stored token, /.env, the source map, CORS, cookie flags and dev leftovers', async () => {
    const found = items(await scan('scan_security'));
    const byTitle = new Map(found.map((i) => [i.title, i]));

    const leaked = byTitle.get('Stripe secret key exposed in JS bundle (/assets/bundle.js)');
    expect(leaked).toMatchObject({
      severity: 'critical',
      type: 'secret',
      fixKind: 'manual',
      fixable: false,
    });
    expect(leaked?.hint).toMatch(/rotate this key first/i);

    const stored = found.find((i) => i.title.includes('localStorage'));
    expect(stored).toMatchObject({ severity: 'high' });
    expect(stored?.hint).toMatch(/move to HttpOnly Secure SameSite cookie/i);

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
      expect(['autofix', 'assisted', 'manual']).toContain(i.fixKind);
      expect(i.count).toBeGreaterThan(0);
      expect(i.hint.length).toBeGreaterThan(0);
      expect(i.risk.length).toBeGreaterThan(0);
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
    expect(out.notes.join(' ')).toMatch(/skipped, opt-in/);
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
    const parsed = outputs.map((o) => ({ ...parseScan(o), notes: notesOf(o) }));
    const all = parsed.flatMap((out) => out.rows);
    expect(all.length).toBeGreaterThan(0);
    const texts = [
      ...all.flatMap((i) => [i.title, i.hint, i.risk].filter((t) => t !== '')),
      ...parsed.flatMap((out) => out.notes),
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
    const out = parseScan(res.text);
    const serious = out.rows.filter((i) => i.severity === 'critical' || i.severity === 'high');
    expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
    expect(notesOf(res.text)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/scanner .* failed/i)]),
    );
  }, 30_000);
});
