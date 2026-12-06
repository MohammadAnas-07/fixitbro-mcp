import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  EvidenceSchema,
  FixRunSchema,
  FixSchema,
  IssueSchema,
  redactValue,
  RunSchema,
  type Evidence,
  type Fix,
  type FixRun,
  type Issue,
  type Logger,
  type Run,
} from '@fixitbro/shared';
import { z } from 'zod';
import { FixItBroError } from '../errors.js';
import { renameWithRetry } from '../files/rename.js';
import { ensureIgnored } from './ignore.js';
import { BACKUP_MIN_AGE_MS, enforceRetention, MAX_STORE_BYTES } from './retention.js';

const MAX_RUNS = 20;
const MAX_ISSUES = 1000;
/** Fix records kept; older ones are dropped. */
export const MAX_FIXES = 200;
const MAX_FIX_RUNS = 50;
/** Fix states that can still be undone (or are mid-fix): never pruned. */
const LIVE_FIX: ReadonlySet<Fix['status']> = new Set(['fixing', 'fixed', 'verified']);

const FILES = {
  runs: 'runs.json',
  issues: 'issues.json',
  evidence: 'evidence.json',
  fixes: 'fixes.json',
  fixRuns: 'fix-runs.json',
} as const;
type Kind = keyof typeof FILES;

/**
 * JSON-file store in `.fixitbro/`. Every record is redacted and schema-checked
 * before it is written; writes are serialized and atomic (temp file + rename).
 */
export class JsonStore {
  private runs = new Map<string, Run>();
  private issues = new Map<string, Issue>();
  private evidence = new Map<string, Evidence>();
  private fixes = new Map<string, Fix>();
  private fixRuns = new Map<string, FixRun>();
  private queue: Promise<void> = Promise.resolve();

  constructor(
    readonly dir: string,
    private readonly logger: Logger,
  ) {}

  async load(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await assertRealFolder(this.dir);
    await assertRealFolder(join(this.dir, 'backups'));
    ensureIgnored(this.dir);
    this.runs = new Map((await this.read('runs', RunSchema)).map((r) => [r.id, r]));
    this.issues = new Map((await this.read('issues', IssueSchema)).map((i) => [i.id, i]));
    this.evidence = new Map(
      (await this.read('evidence', EvidenceSchema)).map((e) => [e.issue_id, e]),
    );
    this.fixes = new Map((await this.read('fixes', FixSchema)).map((f) => [f.id, f]));
    this.fixRuns = new Map((await this.read('fixRuns', FixRunSchema)).map((r) => [r.id, r]));
  }

  /**
   * Retention (docs/database.md section 5), run at startup: issues whose latest run was pruned,
   * their evidence, and fix records that are older than 7 days, cannot be undone and whose issue
   * is gone. Then backups and the size cap (retention.ts).
   */
  async prune(now = Date.now(), maxBytes = MAX_STORE_BYTES): Promise<void> {
    // An empty runs file (lost or invalid) must not wipe every issue.
    const issues = this.runs.size > 0 && dropWhere(this.issues, (i) => !this.runs.has(i.run_id));
    const evidence = dropWhere(this.evidence, (e) => !this.issues.has(e.issue_id));
    const latest = new Set([...this.fixRuns.values()].at(-1)?.fix_ids ?? []);
    const fixes = dropWhere(
      this.fixes,
      (f) =>
        !LIVE_FIX.has(f.status) &&
        !latest.has(f.id) &&
        !this.issues.has(f.issue_id) &&
        now - Date.parse(f.updated_at) > BACKUP_MIN_AGE_MS,
    );
    if (issues) await this.persist('issues', [...this.issues.values()]);
    if (evidence) await this.persist('evidence', [...this.evidence.values()]);
    if (fixes) await this.persist('fixes', [...this.fixes.values()]);
    const live = [...this.fixes.values()].filter((f) => LIVE_FIX.has(f.status) || latest.has(f.id));
    await enforceRetention(
      this.dir,
      {
        known: new Set(this.fixes.keys()),
        protected: new Set(live.map((f) => f.id)),
        now,
        maxBytes,
      },
      this.logger,
    );
  }

  getFix(id: string): Fix | undefined {
    return this.fixes.get(id);
  }

  /** Oldest first, capped at MAX_FIXES. */
  listFixes(): Fix[] {
    return [...this.fixes.values()];
  }

  getFixRun(id: string): FixRun | undefined {
    return this.fixRuns.get(id);
  }

  /** Oldest first, capped at MAX_FIX_RUNS. */
  listFixRuns(): FixRun[] {
    return [...this.fixRuns.values()];
  }

  async putFix(fix: Fix): Promise<Fix> {
    const clean = FixSchema.parse(redactValue(fix));
    this.fixes.delete(clean.id);
    this.fixes.set(clean.id, clean);
    trim(this.fixes, MAX_FIXES);
    await this.persist('fixes', [...this.fixes.values()]);
    return clean;
  }

  async putFixRun(run: FixRun): Promise<FixRun> {
    const clean = FixRunSchema.parse(run);
    this.fixRuns.delete(clean.id);
    this.fixRuns.set(clean.id, clean);
    trim(this.fixRuns, MAX_FIX_RUNS);
    await this.persist('fixRuns', [...this.fixRuns.values()]);
    return clean;
  }

  getIssue(id: string): Issue | undefined {
    return this.issues.get(id);
  }

  findByFingerprint(fingerprint: string): Issue | undefined {
    for (const issue of this.issues.values()) if (issue.fingerprint === fingerprint) return issue;
    return undefined;
  }

  listIssues(): Issue[] {
    return [...this.issues.values()];
  }

  /** Oldest first, capped at MAX_RUNS. */
  listRuns(): Run[] {
    return [...this.runs.values()];
  }

  getEvidence(issueId: string): Evidence | undefined {
    return this.evidence.get(issueId);
  }

  async putRun(run: Run): Promise<void> {
    const clean = RunSchema.parse(redactValue(run));
    this.runs.delete(clean.id);
    this.runs.set(clean.id, clean);
    trim(this.runs, MAX_RUNS);
    await this.persist('runs', [...this.runs.values()]);
  }

  async putIssue(issue: Issue): Promise<Issue> {
    const clean = IssueSchema.parse(redactValue(issue));
    this.issues.delete(clean.id);
    this.issues.set(clean.id, clean);
    trim(this.issues, MAX_ISSUES);
    await this.persist('issues', [...this.issues.values()]);
    return clean;
  }

  async addEvidence(issueId: string, sample: string): Promise<void> {
    const prev = this.evidence.get(issueId)?.samples ?? [];
    const samples = [sample, ...prev.filter((s) => s !== sample)].slice(0, 5);
    const clean = EvidenceSchema.parse(
      redactValue({ issue_id: issueId, updated_at: new Date().toISOString(), samples }),
    );
    this.evidence.set(issueId, clean);
    for (const id of this.evidence.keys()) if (!this.issues.has(id)) this.evidence.delete(id);
    await this.persist('evidence', [...this.evidence.values()]);
  }

  /** The store file, else its `.bak` copy (previous good write), else empty. Never throws on bad data. */
  private async read<T>(kind: Kind, schema: z.ZodType<T>): Promise<T[]> {
    const path = join(this.dir, FILES[kind]);
    const main = await readRecords(path, schema);
    if (main.ok) return main.data;
    if (main.exists) {
      // Keep the bad file for inspection.
      this.logger.warn('store file invalid, trying the backup copy', { file: FILES[kind] });
      await rename(path, `${path}.invalid`).catch((error: unknown) => {
        this.logger.warn('could not move the invalid store file', { file: FILES[kind], error });
      });
    }
    const backup = await readRecords(`${path}.bak`, schema);
    if (backup.ok) {
      if (main.exists) this.logger.warn('store restored from backup', { file: FILES[kind] });
      return backup.data;
    }
    if (main.exists || backup.exists)
      this.logger.warn('store file and backup invalid, starting empty', { file: FILES[kind] });
    return [];
  }

  private persist(kind: Kind, data: unknown[]): Promise<void> {
    const text = JSON.stringify(data);
    const write = this.queue.then(() => atomicWrite(join(this.dir, FILES[kind]), text));
    this.queue = write.catch((error: unknown) => {
      this.logger.error('store write failed', { file: FILES[kind], error });
    });
    return write;
  }
}

type ReadResult<T> = { ok: true; data: T[] } | { ok: false; exists: boolean };

async function readRecords<T>(path: string, schema: z.ZodType<T>): Promise<ReadResult<T>> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return { ok: false, exists: false };
    throw error;
  }
  const parsed = z.array(schema).safeParse(safeJson(text));
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, exists: true };
}

/** Temp file + rename; the previous good file is kept as `.bak` for recovery. */
async function atomicWrite(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, text, 'utf8');
  await copyFile(path, `${path}.bak`).catch((error: unknown) => {
    if (!isNotFound(error)) throw error;
  });
  try {
    await renameWithRetry(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/** Deletes matching entries; true when any was deleted. */
function dropWhere<V>(map: Map<string, V>, drop: (value: V) => boolean): boolean {
  const before = map.size;
  for (const [key, value] of map) if (drop(value)) map.delete(key);
  return map.size < before;
}

function trim<V>(map: Map<string, V>, max: number): void {
  for (const key of map.keys()) {
    if (map.size <= max) return;
    map.delete(key);
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    // Reported by the caller as an invalid store file.
    return null;
  }
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/**
 * `.fixitbro` and its backups folder must be real folders, not links: a cloned repo can ship them
 * as a symlink or junction, and retention deletes and renames files inside them. Missing is fine.
 */
async function assertRealFolder(path: string): Promise<void> {
  const st = await lstat(path).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  if (st !== null && (st.isSymbolicLink() || !st.isDirectory()))
    throw new FixItBroError(`${path} is not a real folder (link or file). Remove it and restart.`);
}
