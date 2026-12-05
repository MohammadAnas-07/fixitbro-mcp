import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { createLogger, type Issue, type IssueStatus } from '@fixitbro/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FixBusyError, FixRefusedError } from '../errors.js';
import { EventBus } from '../events/bus.js';
import { JsonStore } from '../store/jsonStore.js';
import { FixEngine, PLAN_TTL_MS, type VerifyResult } from './engine.js';
import { ROTATE_FIRST } from './safety.js';

const HTML =
  '<!doctype html>\n<html>\n  <head>\n    <meta charset="utf-8" />\n  </head>\n</html>\n';
const OK: VerifyResult = { cleared: true, newSevere: [], commandFailure: null };

function issue(patch: Partial<Issue> & Pick<Issue, 'details'>): Issue {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    run_id: randomUUID(),
    fingerprint: randomUUID(),
    type: 'seo',
    severity: 'medium',
    title: 'Missing lang',
    file: null,
    line: null,
    evidence_redacted: '',
    fix_kind: 'autofix',
    fix_hint: 'Add lang.',
    prod_risk: 'Bad.',
    status: 'found',
    count: 1,
    created_at: now,
    updated_at: now,
    ...patch,
  };
}

const langIssue = (): Issue => issue({ details: { scanner: 'seo', rule: 'lang_missing' } });

describe('FixEngine', () => {
  let root: string;
  let store: JsonStore;
  let issues: Map<string, Issue>;
  let verify: ReturnType<typeof vi.fn<() => Promise<VerifyResult>>>;
  let engine: FixEngine;
  let clock: number;

  const make = (): FixEngine =>
    new FixEngine(
      root,
      store,
      new EventBus(() => undefined),
      {
        verify: () => verify(),
        baseline: () => Promise.resolve(),
        getIssue: (id) => {
          const found = issues.get(id);
          if (found === undefined) throw new Error('no issue');
          return found;
        },
        listIssues: () => [...issues.values()],
        setIssueStatus: async (id, status: IssueStatus) => {
          const found = issues.get(id);
          if (found !== undefined) issues.set(id, { ...found, status });
          await Promise.resolve();
        },
      },
      createLogger({ level: 'error', write: () => undefined }),
      () => clock,
    );

  const add = (i: Issue): Issue => {
    issues.set(i.id, i);
    return i;
  };
  const read = (p: string): string => readFileSync(join(root, p), 'utf8');

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-engine-')));
    writeFileSync(join(root, 'index.html'), HTML);
    store = new JsonStore(join(root, '.fixitbro'), createLogger({ level: 'error' }));
    await store.load();
    issues = new Map();
    verify = vi.fn(() => Promise.resolve(OK));
    clock = Date.now();
    engine = make();
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('previews without writing, then applies, backs up and verifies', async () => {
    const i = add(langIssue());
    const plan = engine.preview(i);
    expect(plan.diff).toContain('+<html lang="en">');
    expect(read('index.html')).toBe(HTML);
    const fix = await engine.exclusive(() => engine.apply(plan));
    expect(fix.status).toBe('verified');
    expect(read('index.html')).toContain('<html lang="en">');
    const backup = join(root, fix.backup_path, 'index.html');
    expect(readFileSync(backup, 'utf8')).toBe(HTML);
    if (process.platform !== 'win32') expect(statSync(backup).mode & 0o777).toBe(0o600);
    expect(read('.fixitbro/.gitignore')).toBe('*\n');
    expect(issues.get(i.id)?.status).toBe('verified');
  });

  it('refuses a stale plan when the file changed after planning', async () => {
    const plan = engine.preview(add(langIssue()));
    writeFileSync(join(root, 'index.html'), `${HTML}<!-- edited -->\n`);
    await expect(engine.exclusive(() => engine.apply(plan))).rejects.toThrow(
      /file changed, re-plan/i,
    );
    expect(read('index.html')).toContain('edited');
  });

  it('keeps CRLF line endings and the missing trailing newline', async () => {
    const crlf = HTML.replace(/\n/g, '\r\n').replace(/\r\n$/, '');
    writeFileSync(join(root, 'index.html'), crlf);
    const i = add(issue({ details: { scanner: 'seo', rule: 'viewport_missing' } }));
    await engine.exclusive(() => engine.apply(engine.preview(i)));
    const after = read('index.html');
    expect(after).toContain('<meta name="viewport"');
    expect(after.replace(/\r\n/g, '')).not.toContain('\n');
    expect(after.endsWith('</html>')).toBe(true);
  });

  it('allows one fix operation at a time', async () => {
    let release = (): void => undefined;
    const slow = engine.exclusive(() => new Promise<void>((r) => (release = r)));
    await expect(engine.exclusive(() => Promise.resolve())).rejects.toBeInstanceOf(FixBusyError);
    expect(engine.fixing).toBe(true);
    release();
    await slow;
    expect(engine.fixing).toBe(false);
  });

  it('never fixes a leaked secret, not even with AI edits', () => {
    const secret = add(
      issue({ type: 'secret', details: { scanner: 'project_secrets', rule: 'aws_access_key' } }),
    );
    writeFileSync(join(root, 'config.js'), 'const k = "FAKE_API_KEY_EXAMPLE";\n');
    expect(() => engine.preview(secret)).toThrow(ROTATE_FIRST);
    expect(() =>
      engine.planEdits(
        secret,
        [{ path: 'config.js', find: 'FAKE_API_KEY_EXAMPLE', replace: 'x' }],
        'x',
      ),
    ).toThrow(/Rotate the key first/);
    expect(ROTATE_FIRST).toMatch(/move it to server env/);
  });

  it('refuses AI edits to protected or outside files and finds that do not match once', () => {
    const i = add(issue({ type: 'console', details: {} }));
    writeFileSync(join(root, 'a.js'), 'x();\nx();\n');
    writeFileSync(join(root, '.env'), 'A=1\n');
    writeFileSync(join(root, 'package-lock.json'), '{}\n');
    const plan =
      (path: string, find = 'x') =>
      () =>
        engine.planEdits(i, [{ path, find, replace: 'y' }], 's');
    expect(plan('../outside.js')).toThrow(/outside PROJECT_ROOT/);
    expect(plan('.env')).toThrow(/protected/);
    expect(plan('package-lock.json', '{}')).toThrow(/protected/);
    expect(plan('a.js', 'x();')).toThrow(/matches 2 times/);
    expect(plan('a.js', 'nope')).toThrow(/matches 0 times/);
  });

  it('refuses files that are not UTF-8, and oversized files', () => {
    const i = add(issue({ type: 'console', details: {} }));
    writeFileSync(join(root, 'latin1.js'), Buffer.from([0x61, 0xe9, 0x0a]));
    writeFileSync(join(root, 'big.js'), 'a'.repeat(201 * 1024));
    const plan = (path: string) => () =>
      engine.planEdits(i, [{ path, find: 'a', replace: 'b' }], 's');
    expect(plan('latin1.js')).toThrow(/not UTF-8/);
    expect(plan('big.js')).toThrow(/over 200 KB/);
  });

  it('redacts secrets in plan diffs and stored fix records', async () => {
    const i = add(issue({ type: 'console', details: {} }));
    writeFileSync(join(root, 'cfg.js'), 'const x = 1;\n');
    const leak = 'api_key=FAKE_API_KEY_EXAMPLE_123456';
    const plan = engine.planEdits(
      i,
      [{ path: 'cfg.js', find: 'const x = 1;', replace: `const x = '${leak}';` }],
      's',
    );
    expect(plan.diff).not.toContain('FAKE_API_KEY_EXAMPLE_123456');
    const fix = await engine.exclusive(() => engine.apply(plan));
    expect(JSON.stringify(store.getFix(fix.id))).not.toContain('FAKE_API_KEY_EXAMPLE_123456');
  });

  it('rolls back a fix whose verification fails, byte-identical', async () => {
    const i = add(issue({ type: 'console', details: {} }));
    writeFileSync(join(root, 'app.js'), 'const a = 1;\r\nrun(a);\r\n');
    const before = readFileSync(join(root, 'app.js'));
    verify.mockResolvedValueOnce({ cleared: true, newSevere: [], commandFailure: 'tsc failed' });
    const plan = engine.planEdits(
      i,
      [{ path: 'app.js', find: 'run(a);', replace: 'run(b' }],
      'bad',
    );
    const fix = await engine.exclusive(() => engine.apply(plan));
    expect(fix.status).toBe('rolled_back');
    expect(fix.reason).toContain('tsc failed');
    expect(readFileSync(join(root, 'app.js')).equals(before)).toBe(true);
    expect(issues.get(i.id)?.status).toBe('failed');
  });

  it('rolls back when the issue is still there or new High issues appear', async () => {
    verify.mockResolvedValueOnce({ cleared: false, newSevere: [], commandFailure: null });
    const first = await engine.exclusive(() => engine.apply(engine.preview(add(langIssue()))));
    expect(first.status).toBe('rolled_back');
    expect(first.reason).toMatch(/still there/);
    verify.mockResolvedValueOnce({ cleared: true, newSevere: ['TypeError'], commandFailure: null });
    const second = await engine.exclusive(() => engine.apply(engine.preview(add(langIssue()))));
    expect(second.reason).toMatch(/new High\/Critical issues: TypeError/);
    expect(read('index.html')).toBe(HTML);
  });

  it('undo restores byte-identical content, and refuses with a conflict after a later edit', async () => {
    const original = readFileSync(join(root, 'index.html'));
    const fix = await engine.exclusive(() => engine.apply(engine.preview(add(langIssue()))));
    const undone = await engine.exclusive(() => engine.undoFix(fix.id));
    expect(undone.status).toBe('undone');
    expect(readFileSync(join(root, 'index.html')).equals(original)).toBe(true);

    const again = await engine.exclusive(() => engine.apply(engine.preview(add(langIssue()))));
    writeFileSync(join(root, 'index.html'), `${read('index.html')}<!-- later -->\n`);
    const changed = read('index.html');
    await expect(engine.exclusive(() => engine.undoFix(again.id))).rejects.toThrow(/Undo conflict/);
    expect(read('index.html')).toBe(changed);
  });

  it('undo never trusts a stored backup_path or a backup that does not match the original', async () => {
    // A cloned repo can ship .fixitbro/fixes.json: point a "verified" fix at a folder outside the root.
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-outside-')));
    writeFileSync(join(outside, 'index.html'), 'TOP-SECRET-OUTSIDE-ROOT');
    try {
      const fix = await engine.exclusive(() => engine.apply(engine.preview(add(langIssue()))));
      const fixed = read('index.html');
      const planted = { ...fix, backup_path: relative(root, outside).split(sep).join('/') };
      await store.putFix(planted);
      await engine.exclusive(() => engine.undoFix(fix.id));
      expect(read('index.html')).toBe(HTML); // The real backup, not the planted folder.

      // A backup whose bytes are not the recorded original is refused; nothing is written.
      const again = await engine.exclusive(() => engine.apply(engine.preview(add(langIssue()))));
      writeFileSync(join(root, '.fixitbro', 'backups', again.id, 'index.html'), 'TAMPERED');
      await expect(engine.exclusive(() => engine.undoFix(again.id))).rejects.toThrow(
        /backup does not match/i,
      );
      expect(read('index.html')).toBe(fixed);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('creates a missing .gitignore and undo deletes it again', async () => {
    const i = add(
      issue({ type: 'secret', details: { scanner: 'project_secrets', rule: 'gitignore_env' } }),
    );
    const fix = await engine.exclusive(() => engine.apply(engine.preview(i)));
    expect(read('.gitignore')).toContain('.env*');
    await engine.exclusive(() => engine.undoFix(fix.id));
    expect(existsSync(join(root, '.gitignore'))).toBe(false);
  });

  it('expires plans after 15 minutes', () => {
    const plan = engine.preview(add(langIssue()));
    clock += PLAN_TTL_MS + 1;
    expect(() => engine.getPlan(plan.planId, plan.issueId)).toThrow(/expired/);
  });

  it('limits AI edits to 5 files and 200 changed lines per call', () => {
    const i = add(issue({ type: 'console', details: {} }));
    const edits = Array.from({ length: 6 }, (_, n) => {
      writeFileSync(join(root, `f${String(n)}.js`), 'a\n');
      return { path: `f${String(n)}.js`, find: 'a', replace: 'b' };
    });
    expect(() => engine.planEdits(i, edits, 's')).toThrow(/at most 5 files/);
    expect(() => engine.planEdits(i, edits.slice(0, 5), 's')).not.toThrow();

    writeFileSync(join(root, 'big.js'), 'x\n');
    const big = [{ path: 'big.js', find: 'x', replace: 'y\n'.repeat(200) }];
    expect(() => engine.planEdits(i, big, 's')).toThrow(/at most 200 lines/);
    const ok = [{ path: 'big.js', find: 'x', replace: 'y\n'.repeat(150) }];
    expect(() => engine.planEdits(i, ok, 's')).not.toThrow();
  });

  it('fix_all: dry run writes nothing; apply chains same-file fixes; undo_run restores', async () => {
    mkdirSync(join(root, 'src'));
    const original = readFileSync(join(root, 'index.html'));
    add(langIssue());
    add(issue({ details: { scanner: 'seo', rule: 'viewport_missing' } }));
    add(issue({ details: { scanner: 'seo', rule: 'title_missing' } }));
    add(issue({ type: 'secret', details: { scanner: 'project_secrets', rule: 'stripe_key' } }));
    add(issue({ type: 'console', fix_kind: 'assisted', details: {} }));

    const dry = await engine.fixAll({ apply: false });
    expect(dry.plans).toHaveLength(3);
    expect(dry.filesChanged).toEqual(['index.html']);
    expect(dry.manual[0]?.reason).toBe(ROTATE_FIRST);
    expect(dry.needsAi).toHaveLength(1);
    expect(readFileSync(join(root, 'index.html')).equals(original)).toBe(true);

    const done = await engine.exclusive(() => engine.fixAll({ apply: true }));
    expect(done.fixes.map((f) => f.status)).toEqual(['verified', 'verified', 'verified']);
    expect(store.getFixRun(done.runId ?? '')?.done).toBe(5 - 2);
    const html = read('index.html');
    expect(html).toContain('lang="en"');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('<title>TODO');

    const undo = await engine.exclusive(() => engine.undoRun(done.runId ?? ''));
    expect(undo.conflict).toBeNull();
    expect(undo.undone).toHaveLength(3);
    expect(readFileSync(join(root, 'index.html')).equals(original)).toBe(true);
  });

  it('undo_run refuses when fix records of the run were pruned, and keeps the run undoable', async () => {
    const original = readFileSync(join(root, 'index.html'));
    add(langIssue());
    const done = await engine.exclusive(() => engine.fixAll({ apply: true }));
    const [applied] = done.fixes;
    if (applied === undefined) throw new Error('no fix');
    // Later fixes push the run's record out of the capped store.
    for (let n = 0; n < 200; n++)
      await store.putFix({ ...applied, id: randomUUID(), run_id: null, status: 'undone' });
    expect(store.getFix(applied.id)).toBeUndefined();

    const undo = await engine.exclusive(() => engine.undoRun(done.runId ?? ''));
    expect(undo.conflict).toMatch(/backups/);
    expect(store.getFixRun(done.runId ?? '')?.status).toBe('done');
    expect(readFileSync(join(root, 'index.html')).equals(original)).toBe(false);
  });

  it('refuses a path that escapes through a junction or symlink', () => {
    const outside = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-out-')));
    writeFileSync(join(outside, 'x.js'), 'a\n');
    // A directory junction needs no admin rights on Windows; on POSIX the type is ignored.
    symlinkSync(outside, join(root, 'link'), 'junction');
    const i = add(issue({ type: 'console', details: {} }));
    expect(() =>
      engine.planEdits(i, [{ path: 'link/x.js', find: 'a', replace: 'b' }], 's'),
    ).toThrow(FixRefusedError);
    rmSync(outside, { recursive: true, force: true });
  });
});
