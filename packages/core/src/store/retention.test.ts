import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLogger,
  IssueStatusSchema,
  SeveritySchema,
  type Fix,
  type Issue,
  type Run,
} from '@fixitbro/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { JsonStore } from './jsonStore.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const zeros = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

const run = (): Run => ({
  id: randomUUID(),
  target_url: 'http://localhost:5173/',
  started_at: iso(NOW),
  finished_at: iso(NOW),
  status: 'done',
  summary: {
    by_severity: zeros(SeveritySchema.options),
    by_status: zeros(IssueStatusSchema.options),
  },
});

const issue = (runId: string): Issue => ({
  id: randomUUID(),
  run_id: runId,
  fingerprint: randomUUID(),
  type: 'console',
  severity: 'high',
  title: 't',
  file: null,
  line: null,
  evidence_redacted: '',
  fix_kind: 'manual',
  fix_hint: 'h',
  prod_risk: 'r',
  count: 1,
  details: {},
  status: 'found',
  created_at: iso(NOW),
  updated_at: iso(NOW),
});

const fix = (issueId: string, status: Fix['status'], ageDays: number): Fix => {
  const id = randomUUID();
  return {
    id,
    issue_id: issueId,
    run_id: null,
    plan_id: randomUUID(),
    source: 'autofix',
    summary: 's',
    risk: 'low',
    needs_review: false,
    diff: '',
    files: [{ path: 'a.js', before: 'a'.repeat(64), after: null }],
    backup_path: `.fixitbro/backups/${id}`,
    status,
    step: null,
    reason: null,
    created_at: iso(NOW - ageDays * DAY),
    updated_at: iso(NOW - ageDays * DAY),
  };
};

describe('store retention (docs/database.md section 5)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const open = async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fixitbro-retention-'));
    dirs.push(dir);
    const store = new JsonStore(dir, createLogger({ level: 'error' }));
    await store.load();
    return { dir, store };
  };
  const backup = (dir: string, id: string, bytes: number, ageDays: number) => {
    const path = join(dir, 'backups', id);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'a.js'), 'x'.repeat(bytes));
    const t = new Date(NOW - ageDays * DAY);
    utimesSync(path, t, t);
    return path;
  };

  it('keeps the last 20 runs and drops issues, evidence and old dead fixes of pruned runs', async () => {
    const { dir, store } = await open();
    const runs = Array.from({ length: 25 }, run);
    const [first] = runs;
    const last = runs.at(-1);
    if (first === undefined || last === undefined) throw new Error('no runs');
    for (const r of runs) await store.putRun(r);
    const oldIssue = await store.putIssue(issue(first.id));
    const liveIssue = await store.putIssue(issue(last.id));
    await store.addEvidence(oldIssue.id, 'sample');
    const deadOld = await store.putFix(fix(oldIssue.id, 'undone', 8));
    const deadNew = await store.putFix(fix(oldIssue.id, 'failed', 1));
    const undoable = await store.putFix(fix(oldIssue.id, 'fixed', 30));
    backup(dir, deadOld.id, 10, 8);
    backup(dir, undoable.id, 10, 30);

    const again = new JsonStore(dir, createLogger({ level: 'error' }));
    await again.load();
    await again.prune(NOW);
    expect(again.listRuns()).toHaveLength(20);
    expect(again.getIssue(oldIssue.id)).toBeUndefined();
    expect(again.getEvidence(oldIssue.id)).toBeUndefined();
    expect(again.getIssue(liveIssue.id)).toBeDefined();
    expect(again.getFix(deadOld.id)).toBeUndefined(); // > 7 days, not undoable, issue gone.
    expect(again.getFix(deadNew.id)).toBeDefined(); // younger than 7 days.
    expect(again.getFix(undoable.id)).toBeDefined(); // still undoable.
    expect(existsSync(join(dir, 'backups', deadOld.id))).toBe(false);
    expect(existsSync(join(dir, 'backups', undoable.id))).toBe(true);
  });

  it('never drops issues when the runs file is empty or lost', async () => {
    const { dir, store } = await open();
    const kept = await store.putIssue(issue(randomUUID()));
    await store.prune(NOW);
    expect(store.getIssue(kept.id)).toBeDefined();
    expect(existsSync(join(dir, 'issues.json'))).toBe(true);
  });

  it('removes orphan backups only after 7 days', async () => {
    const { dir, store } = await open();
    const young = backup(dir, randomUUID(), 10, 2);
    const old = backup(dir, randomUUID(), 10, 9);
    await store.prune(NOW);
    expect(existsSync(young)).toBe(true);
    expect(existsSync(old)).toBe(false);
  });

  it('size cap: removes .invalid files, then oldest unprotected backups; keeps .bak and undoable backups', async () => {
    const { dir, store } = await open();
    const r = run();
    await store.putRun(r);
    const i = await store.putIssue(issue(r.id));
    await store.putIssue(issue(r.id)); // issues.json.bak exists now.
    const undoable = await store.putFix(fix(i.id, 'verified', 40));
    const undone = await store.putFix(fix(i.id, 'undone', 1));
    writeFileSync(join(dir, 'runs.json.invalid'), 'x'.repeat(3000));
    const orphanYoung = backup(dir, randomUUID(), 3000, 1);
    const undoneBackup = backup(dir, undone.id, 3000, 1);
    const undoableBackup = backup(dir, undoable.id, 6000, 40);

    await store.prune(NOW, 8000);
    expect(existsSync(join(dir, 'runs.json.invalid'))).toBe(false);
    expect(existsSync(orphanYoung)).toBe(false);
    expect(existsSync(undoneBackup)).toBe(false);
    expect(existsSync(undoableBackup)).toBe(true); // over the cap, but undo still needs it.
    expect(existsSync(join(dir, 'issues.json.bak'))).toBe(true);
  });
});

describe('size cap after the age rule', () => {
  it('counts what is left after old backups were removed, so the cap still applies', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fixitbro-retention-'));
    try {
      const store = new JsonStore(dir, createLogger({ level: 'error' }));
      await store.load();
      const make = (id: string, bytes: number, ageDays: number) => {
        const path = join(dir, 'backups', id);
        mkdirSync(path, { recursive: true });
        writeFileSync(join(path, 'a.js'), 'x'.repeat(bytes));
        const t = new Date(NOW - ageDays * DAY);
        utimesSync(path, t, t);
        return path;
      };
      const old = make(randomUUID(), 20_000, 9);
      const young = make(randomUUID(), 3000, 1);
      await store.prune(NOW, 2000);
      expect(existsSync(old)).toBe(false);
      expect(existsSync(young)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
