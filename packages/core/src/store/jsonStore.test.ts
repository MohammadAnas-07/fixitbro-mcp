import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '@fixitbro/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { JsonStore } from './jsonStore.js';

describe('JsonStore', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('keeps issues saved before fix_kind, fix_hint and prod_risk existed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fixitbro-store-'));
    dirs.push(dir);
    const now = new Date().toISOString();
    const legacy = {
      id: randomUUID(),
      run_id: randomUUID(),
      fingerprint: 'fp',
      type: 'console',
      severity: 'high',
      title: 'TypeError',
      file: null,
      line: null,
      evidence_redacted: '',
      status: 'found',
      count: 1,
      details: {},
      created_at: now,
      updated_at: now,
    };
    writeFileSync(join(dir, 'issues.json'), JSON.stringify([legacy]));
    const store = new JsonStore(dir, createLogger({ level: 'error' }));
    await store.load();
    expect(store.getIssue(legacy.id)).toMatchObject({ title: 'TypeError', fix_kind: 'manual' });
  });

  const fresh = () => {
    const dir = mkdtempSync(join(tmpdir(), 'fixitbro-store-'));
    dirs.push(dir);
    return dir;
  };
  const issue = (title: string) => {
    const now = new Date().toISOString();
    return {
      id: randomUUID(),
      run_id: randomUUID(),
      fingerprint: randomUUID(),
      type: 'console' as const,
      severity: 'high' as const,
      title,
      file: null,
      line: null,
      evidence_redacted: '',
      status: 'found' as const,
      count: 1,
      details: {},
      fix_kind: 'manual' as const,
      fix_hint: 'hint',
      prod_risk: 'risk',
      created_at: now,
      updated_at: now,
    };
  };

  it.each([
    ['truncated JSON', '[{"id":'],
    ['empty file', ''],
    ['not an array', '{"a":1}'],
    ['wrong records', '[{"id":"x"}]'],
    ['binary garbage', String.fromCharCode(0, 255, 254, 1)],
  ])('recovers from a corrupt store file (%s) using the backup copy', async (_name, bad) => {
    const dir = fresh();
    const store = new JsonStore(dir, createLogger({ level: 'error' }));
    await store.load();
    const a = issue('first');
    await store.putIssue(a);
    await store.putIssue(issue('second')); // issues.json.bak now holds `first`.
    writeFileSync(join(dir, 'issues.json'), bad);

    const again = new JsonStore(dir, createLogger({ level: 'error' }));
    await again.load();
    expect(again.getIssue(a.id)?.title).toBe('first');
    expect(existsSync(join(dir, 'issues.json.invalid'))).toBe(true);
  });

  it('starts clean when the file and its backup are both corrupt', async () => {
    const dir = fresh();
    writeFileSync(join(dir, 'issues.json'), '[{');
    writeFileSync(join(dir, 'issues.json.bak'), 'nope');
    writeFileSync(join(dir, 'fixes.json'), '{"__proto__":{"polluted":true}}');
    const store = new JsonStore(dir, createLogger({ level: 'error' }));
    await store.load();
    expect(store.listIssues()).toEqual([]);
    expect(store.listFixes()).toEqual([]);
    await store.putIssue(issue('after'));
    expect(JSON.parse(readFileSync(join(dir, 'issues.json'), 'utf8'))).toHaveLength(1);
  });

  it('is not prototype-polluted by __proto__, constructor or prototype keys', async () => {
    const dir = fresh();
    // Object-valued dangerous keys in a stored record: rejected by the schema, store starts clean.
    const evil = JSON.stringify(issue('evil')).replace(
      '"details":{}',
      '"__proto__":{"polluted":"yes"},"details":{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}}}',
    );
    writeFileSync(join(dir, 'issues.json'), `[${evil}]`);
    const store = new JsonStore(dir, createLogger({ level: 'error' }));
    await store.load();
    // String-valued dangerous keys are plain data, never prototypes.
    const details = JSON.parse('{"__proto__":"x","constructor":"y","prototype":"z"}') as Record<
      string,
      string
    >;
    const saved = await store.putIssue({ ...issue('second'), details });
    const reloaded = new JsonStore(dir, createLogger({ level: 'error' }));
    await reloaded.load();
    expect(Object.prototype).not.toHaveProperty('polluted');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    const back = reloaded.getIssue(saved.id);
    expect(back === undefined ? null : Object.getPrototypeOf(back.details)).toBe(Object.prototype);
    // `__proto__` is dropped by the schema; the others stay plain own data.
    expect(back?.details).toEqual({ constructor: 'y', prototype: 'z' });
  });
});

describe('JsonStore: .fixitbro must be a real folder', () => {
  // A cloned repo can ship `.fixitbro` (or `.fixitbro/backups`) as a symlink/junction to a folder
  // elsewhere; retention would then delete and rename files there.
  it.each(['.fixitbro', '.fixitbro/backups'])('refuses to load when %s is a link', async (link) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-link-')));
    const victim = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-victim-')));
    try {
      mkdirSync(join(victim, 'precious'), { recursive: true });
      writeFileSync(join(victim, 'issues.json'), 'not json');
      const old = new Date(Date.now() - 30 * 24 * 3600 * 1000);
      utimesSync(join(victim, 'precious'), old, old);
      if (link !== '.fixitbro') mkdirSync(join(root, '.fixitbro'));
      symlinkSync(victim, join(root, ...link.split('/')), 'junction');
      const store = new JsonStore(join(root, '.fixitbro'), createLogger({ level: 'error' }));
      await expect(store.load().then(() => store.prune())).rejects.toThrow(/not a real folder/);
      expect(existsSync(join(victim, 'precious'))).toBe(true);
      expect(readFileSync(join(victim, 'issues.json'), 'utf8')).toBe('not json');
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(victim, { recursive: true, force: true });
    }
  });
});

describe('JsonStore: .fixitbro ignores itself in git', () => {
  const mk = (): string => mkdtempSync(join(tmpdir(), 'fixitbro-ignore-'));
  const open = (root: string): Promise<void> =>
    new JsonStore(join(root, '.fixitbro'), createLogger({ level: 'error' })).load();

  it('writes .fixitbro/.gitignore with "*" when it creates the folder, and leaves the project .gitignore alone', async () => {
    const root = mk();
    try {
      writeFileSync(join(root, '.gitignore'), 'dist\n');
      await open(root);
      expect(readFileSync(join(root, '.fixitbro', '.gitignore'), 'utf8')).toBe('*\n');
      expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe('dist\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('adds it to a folder that already exists without it, and keeps an existing one', async () => {
    const root = mk();
    try {
      mkdirSync(join(root, '.fixitbro'));
      await open(root);
      expect(readFileSync(join(root, '.fixitbro', '.gitignore'), 'utf8')).toBe('*\n');
      writeFileSync(join(root, '.fixitbro', '.gitignore'), 'custom\n');
      await open(root);
      expect(readFileSync(join(root, '.fixitbro', '.gitignore'), 'utf8')).toBe('custom\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
