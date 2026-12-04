import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  EvidenceSchema,
  FixRunSchema,
  FixSchema,
  IssueSchema,
  redact,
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

const MAX_RUNS = 20;
const MAX_ISSUES = 1000;
const MAX_FIXES = 200;
const MAX_FIX_RUNS = 50;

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
    this.runs = new Map((await this.read('runs', RunSchema)).map((r) => [r.id, r]));
    this.issues = new Map((await this.read('issues', IssueSchema)).map((i) => [i.id, i]));
    this.evidence = new Map(
      (await this.read('evidence', EvidenceSchema)).map((e) => [e.issue_id, e]),
    );
    this.fixes = new Map((await this.read('fixes', FixSchema)).map((f) => [f.id, f]));
    this.fixRuns = new Map((await this.read('fixRuns', FixRunSchema)).map((r) => [r.id, r]));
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
    // Text fields only: the generic redactor would mangle the sha256 file hashes.
    const clean = FixSchema.parse({
      ...fix,
      summary: redact(fix.summary),
      diff: redact(fix.diff),
      reason: fix.reason === null ? null : redact(fix.reason),
    });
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

  private async read<T>(kind: Kind, schema: z.ZodType<T>): Promise<T[]> {
    const path = join(this.dir, FILES[kind]);
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch (error) {
      if (isNotFound(error)) return [];
      throw error;
    }
    const parsed = z.array(schema).safeParse(safeJson(text));
    if (parsed.success) return parsed.data;
    // Keep the bad file for inspection and start fresh instead of crashing.
    this.logger.warn('store file invalid, starting empty', { file: FILES[kind] });
    await rename(path, `${path}.invalid`);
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

async function atomicWrite(path: string, text: string): Promise<void> {
  const tmp = `${path}.${randomUUID()}.tmp`;
  await writeFile(tmp, text, 'utf8');
  try {
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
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
