import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  redact,
  type Fix,
  type FixRisk,
  type FixRun,
  type Issue,
  type IssueStatus,
  type Logger,
  type Severity,
} from '@fixitbro/shared';
import { FixBusyError, FixItBroError, FixRefusedError } from '../errors.js';
import type { EventBus } from '../events/bus.js';
import { SEVERITY_RANK } from '../scanners/context.js';
import { MAX_FIXES, type JsonStore } from '../store/jsonStore.js';
import { applyEdits, unifiedDiff, type TextEdit } from './edits.js';
import { atomicWriteFile, backupFile, readBackup } from './files.js';
import { fixerFor, type PlannedEdit } from './fixers/index.js';
import {
  ABSENT_HASH,
  isLeakedSecret,
  MAX_FIX_FILES,
  readEditable,
  resolveWritable,
  ROTATE_FIRST,
  sha256,
} from './safety.js';

/** apply_fix with AI-written edits: at most this many files and changed lines per call. */
const MAX_AI_FILES = 5;
const MAX_AI_CHANGED_LINES = 200;

/** Plans kept at once (each holds file text); older ones expire early. */
const MAX_PLANS = 100;

export const PLAN_TTL_MS = 15 * 60_000;

export interface Plan {
  planId: string;
  issueId: string;
  source: Fix['source'];
  edits: PlannedEdit[];
  summary: string;
  risk: FixRisk;
  needsReview: boolean;
  /** Takes effect only after a dev-server restart or build (see Fixer.needsRestart). */
  needsRestart: boolean;
  /** Redacted unified diff of every file. */
  diff: string;
  files: string[];
  expiresAt: number;
}

/** An edit submitted by the AI client through apply_fix. */
export interface AiEdit extends TextEdit {
  path: string;
}

export interface VerifyResult {
  /** The issue is gone after a re-scan. */
  cleared: boolean;
  /** Titles of new High/Critical issues seen in the re-check. */
  newSevere: string[];
  /** Why VERIFY_COMMAND failed, or null (passed or not configured). */
  commandFailure: string | null;
}

export interface FixHooks {
  /**
   * Records the issues that exist before a fix operation (console, network, server), so verify
   * only blames a fix for issues it really introduced.
   */
  baseline: () => Promise<void>;
  /** Re-scans the issue (after the dev server's hot reload) and runs VERIFY_COMMAND. */
  verify: (issue: Issue, step: (text: string) => Promise<void>) => Promise<VerifyResult>;
  getIssue: (id: string) => Issue;
  listIssues: () => Issue[];
  setIssueStatus: (id: string, status: IssueStatus) => Promise<void>;
}

export interface FixAllOptions {
  /** Only issues at least this severe. */
  severity?: Severity;
  /** false: plan only (dry run), write nothing. */
  apply: boolean;
}

export interface Skipped {
  issue: Issue;
  reason: string;
}

export interface FixAllReport {
  runId: string | null;
  dryRun: boolean;
  /** Dry run: the plans. Apply: the fixes made (any final status). */
  plans: Plan[];
  fixes: Fix[];
  filesChanged: string[];
  /** Needs a person (leaked secrets, manual issues). */
  manual: Skipped[];
  /** No deterministic fix: the AI client should read the code and submit edits via apply_fix. */
  needsAi: Skipped[];
}

const OPEN: ReadonlySet<IssueStatus> = new Set(['found', 'fixed', 'failed']);
const APPLIED: ReadonlySet<Fix['status']> = new Set(['fixed', 'verified']);

/** Plans, applies, verifies, rolls back and undoes fixes. One operation at a time. */
export class FixEngine {
  private readonly plans = new Map<string, Plan>();
  private busy = false;

  constructor(
    private readonly root: string,
    private readonly store: JsonStore,
    private readonly bus: EventBus,
    private readonly hooks: FixHooks,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  /** A fix, fix_all or undo is running. */
  get fixing(): boolean {
    return this.busy;
  }

  /**
   * A process killed mid-fix leaves records "in progress" forever. Close them on start; files may
   * be half-changed, so the reason points at the backup for a manual restore.
   */
  async recoverInterrupted(): Promise<void> {
    const at = iso(this.now());
    for (const fix of this.store.listFixes()) {
      if (fix.status !== 'fixing' && fix.step === null) continue;
      await this.store.putFix({
        ...fix,
        status: 'failed',
        step: null,
        reason: `Interrupted (FixItBro stopped mid-fix). Check the files; originals are in ${fix.backup_path}.`,
        updated_at: at,
      });
      const issue = this.store.getIssue(fix.issue_id);
      if (issue?.status === 'fixing') {
        await this.store.putIssue({ ...issue, status: 'failed', updated_at: at });
      }
    }
    for (const run of this.store.listFixRuns()) {
      if (run.status === 'running') {
        await this.store.putFixRun({ ...run, status: 'done', finished_at: at });
      }
    }
  }

  /** Runs one fix operation; a second concurrent one gets FixBusyError (HTTP 409). */
  async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new FixBusyError();
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  /** Plans the deterministic fix for an issue and stores the plan for 15 minutes. Writes nothing. */
  preview(issue: Issue): Plan {
    refuseSecret(issue);
    const fixer = fixerFor(issue);
    if (fixer === null)
      throw new FixRefusedError(
        'No automatic fix for this issue. Use read_file_and_fix and submit edits via apply_fix.',
      );
    const draft = fixer.plan(issue, this.root);
    return this.store_({
      issueId: issue.id,
      source: 'autofix',
      edits: draft.edits,
      summary: draft.summary,
      risk: draft.risk,
      needsReview: draft.needsReview,
      needsRestart: fixer.needsRestart === true,
    });
  }

  /** Validates AI-supplied edits with the same rules and stores them as a plan. Writes nothing. */
  planEdits(issue: Issue, edits: readonly AiEdit[], summary: string): Plan {
    refuseSecret(issue);
    const planned = edits.map((e) => {
      const file = readEditable(this.root, e.path.replace(/\\/g, '/'));
      return { path: file.path, baseHash: file.hash, find: e.find, replace: e.replace };
    });
    return this.store_({
      issueId: issue.id,
      source: 'ai',
      edits: planned,
      summary,
      risk: 'medium',
      needsReview: true,
      needsRestart: false,
    });
  }

  /** A stored, unexpired plan for this issue. */
  getPlan(planId: string, issueId: string): Plan {
    this.dropExpired();
    const plan = this.plans.get(planId);
    if (plan?.issueId !== issueId)
      throw new FixRefusedError('Plan not found or expired (plans last 15 minutes); re-plan.');
    return plan;
  }

  private store_(p: Omit<Plan, 'planId' | 'diff' | 'files' | 'expiresAt'>): Plan {
    const files = groupByFile(p.edits);
    const maxFiles = p.source === 'ai' ? MAX_AI_FILES : MAX_FIX_FILES;
    if (files.size === 0) throw new FixRefusedError('No edits.');
    if (files.size > maxFiles)
      throw new FixRefusedError(`A fix may change at most ${String(maxFiles)} files.`);
    const diffs: string[] = [];
    for (const [path, edits] of files) {
      const file = readEditable(this.root, path);
      refuseStale(file.hash, edits);
      diffs.push(unifiedDiff(path, file.text ?? '', applyEdits(file.text, edits)));
    }
    const diff = diffs.join('');
    if (p.source === 'ai' && changedLines(diff) > MAX_AI_CHANGED_LINES)
      throw new FixRefusedError(
        `AI edits may change at most ${String(MAX_AI_CHANGED_LINES)} lines per call; split the fix.`,
      );
    this.dropExpired();
    const plan: Plan = {
      ...p,
      planId: randomUUID(),
      diff: redact(diff),
      files: [...files.keys()],
      expiresAt: this.now() + PLAN_TTL_MS,
    };
    this.plans.set(plan.planId, plan);
    // Oldest first: past the cap, the oldest plan must be re-planned.
    for (const id of this.plans.keys()) {
      if (this.plans.size <= MAX_PLANS) break;
      this.plans.delete(id);
    }
    return plan;
  }

  /** Stored plans (bounded). For tests and health checks. */
  get planCount(): number {
    return this.plans.size;
  }

  private dropExpired(): void {
    const now = this.now();
    for (const [id, plan] of this.plans) if (plan.expiresAt <= now) this.plans.delete(id);
  }

  /** Backs up, applies, verifies, and rolls back when verification fails. Call inside exclusive(). */
  async apply(plan: Plan, runId: string | null = null): Promise<Fix> {
    if (plan.expiresAt <= this.now()) throw new FixRefusedError('Plan expired; re-plan.');
    const writes = this.prepare(plan);
    this.plans.delete(plan.planId);
    const issue = this.hooks.getIssue(plan.issueId);
    // fix_all takes one baseline for the whole run.
    if (runId === null) await this.hooks.baseline();
    let fix = await this.putFix(newFix(plan, runId, writes, this.now()));
    await this.hooks.setIssueStatus(issue.id, 'fixing');
    try {
      await this.backup(fix, writes);
      fix = await this.putFix({ ...fix, step: 'Applying' });
      fix = await this.write(fix, writes);
    } catch (error) {
      this.logger.warn('fix write failed', { fixId: fix.id, error });
      await this.hooks.setIssueStatus(issue.id, 'failed');
      return this.putFix({ ...fix, status: 'failed', step: null, reason: errorText(error) });
    }
    return this.verify(fix, plan, issue);
  }

  /** Checks hashes and computes the new content of every file before anything is written. */
  private prepare(plan: Plan): Write[] {
    return [...groupByFile(plan.edits)].map(([path, edits]) => {
      const file = readEditable(this.root, path);
      refuseStale(file.hash, edits);
      const before = file.text === null ? null : readFileSync(file.abs);
      return { path: file.path, abs: file.abs, before, after: applyEdits(file.text, edits) };
    });
  }

  private async backup(fix: Fix, writes: readonly Write[]): Promise<void> {
    const dir = this.backupDir(fix);
    ensureIgnored(join(this.root, '.fixitbro'));
    for (const w of writes) if (w.before !== null) await backupFile(dir, w.path, w.before);
  }

  private async write(fix: Fix, writes: readonly Write[]): Promise<Fix> {
    const done: Write[] = [];
    try {
      for (const w of writes) {
        // Re-check right before the write: the file may have changed during backup.
        resolveWritable(this.root, w.path);
        if (hashOf(w.abs) !== (w.before === null ? ABSENT_HASH : sha256(w.before)))
          throw new FixRefusedError('File changed, re-plan.');
        await atomicWriteFile(w.abs, w.after);
        done.push(w);
      }
    } catch (error) {
      for (const w of done.reverse()) await restore(w.abs, w.before);
      throw error;
    }
    const files = fix.files.map((f) => {
      const w = writes.find((x) => x.path === f.path);
      return { ...f, after: w === undefined ? null : sha256(w.after) };
    });
    return this.putFix({ ...fix, files, status: 'fixed', step: 'Re-scanning' });
  }

  private async verify(fix: Fix, plan: Plan, issue: Issue): Promise<Fix> {
    let current = fix;
    const step = async (text: string): Promise<void> => {
      current = await this.putFix({ ...current, step: text });
    };
    let failure: string | null;
    let cleared = false;
    try {
      const result = await this.hooks.verify(issue, step);
      cleared = result.cleared;
      failure = verifyFailure(result, plan.needsRestart);
    } catch (error) {
      this.logger.warn('fix verification failed', { fixId: fix.id, error });
      failure = `Verification could not run: ${errorText(error)}`;
    }
    if (failure !== null) return this.rollback(current, failure);
    await this.hooks.setIssueStatus(issue.id, cleared ? 'verified' : 'fixed');
    return this.putFix({
      ...current,
      status: cleared ? 'verified' : 'fixed',
      step: null,
      reason: cleared ? null : 'Restart the dev server (or rebuild), then run check_if_fixed.',
    });
  }

  private async rollback(fix: Fix, reason: string): Promise<Fix> {
    const failed = await this.putFix({ ...fix, status: 'failed', step: 'Rolling back', reason });
    const conflicts = await this.restoreFiles(failed);
    await this.hooks.setIssueStatus(fix.issue_id, 'failed');
    return this.putFix({
      ...failed,
      status: conflicts.length === 0 ? 'rolled_back' : 'failed',
      step: null,
      reason:
        conflicts.length === 0
          ? reason
          : `${reason} Could not roll back ${conflicts.join(', ')} (changed since the fix).`,
    });
  }

  /** Restores every file whose hash still equals the post-fix hash; returns the others. */
  private async restoreFiles(fix: Fix): Promise<string[]> {
    const conflicts: string[] = [];
    const restores: { abs: string; original: Buffer | null }[] = [];
    // Read and check every backup first, so a bad one refuses the undo before anything is written.
    for (const f of [...fix.files].reverse()) {
      const abs = resolveWritable(this.root, f.path).abs;
      if (f.after === null || hashOf(abs) !== f.after) {
        if (f.after !== null) conflicts.push(f.path);
        continue;
      }
      const original = f.before === ABSENT_HASH ? null : await this.readOriginal(fix, f);
      restores.push({ abs, original });
    }
    for (const r of restores) await restore(r.abs, r.original);
    return conflicts;
  }

  /**
   * The original bytes of one file. The folder comes from the fix id, never from the stored
   * backup_path (a cloned repo can ship .fixitbro/fixes.json), and must hash to `before`.
   */
  private async readOriginal(fix: Fix, f: Fix['files'][number]): Promise<Buffer> {
    const original = await readBackup(this.backupDir(fix), f.path);
    if (sha256(original) !== f.before)
      throw new FixRefusedError(
        `Undo refused: the backup does not match the original of ${f.path}.`,
      );
    return original;
  }

  private backupDir(fix: Fix): string {
    return join(this.root, '.fixitbro', 'backups', fix.id);
  }

  /** Restores the originals only if every file still matches the post-fix hash. */
  async undoFix(id: string): Promise<Fix> {
    const fix = this.store.getFix(id);
    if (fix === undefined) throw new FixItBroError('Fix not found.');
    if (!APPLIED.has(fix.status))
      throw new FixRefusedError(`Nothing to undo: the fix is ${fix.status}.`);
    const changed = fix.files.filter(
      (f) => f.after === null || hashOf(resolveWritable(this.root, f.path).abs) !== f.after,
    );
    if (changed.length > 0) {
      throw new FixRefusedError(
        `Undo conflict: ${changed.map((f) => f.path).join(', ')} changed after the fix. Nothing was changed.`,
      );
    }
    await this.restoreFiles(fix);
    await this.hooks.setIssueStatus(fix.issue_id, 'found');
    return this.putFix({ ...fix, status: 'undone', step: null, reason: null });
  }

  /** Undoes every applied fix of one fix_all run, newest first. Stops at the first conflict. */
  async undoRun(runId: string): Promise<{ undone: Fix[]; conflict: string | null }> {
    const run = this.store.getFixRun(runId);
    if (run === undefined) throw new FixItBroError('Fix run not found.');
    const missing = run.fix_ids.filter((id) => this.store.getFix(id) === undefined);
    if (missing.length > 0) {
      // Records were pruned from the store; undoing the rest and marking the run undone would leave
      // those edits behind silently.
      return {
        undone: [],
        conflict: `${String(missing.length)} fix record(s) of this run were pruned. Nothing was changed; undo single fixes or restore from .fixitbro/backups (see docs/recovery.md).`,
      };
    }
    const undone: Fix[] = [];
    for (const id of [...run.fix_ids].reverse()) {
      const fix = this.store.getFix(id);
      if (fix === undefined || !APPLIED.has(fix.status)) continue;
      try {
        undone.push(await this.undoFix(id));
      } catch (error) {
        if (!(error instanceof FixRefusedError)) throw error;
        return { undone, conflict: error.message };
      }
    }
    await this.putRun({ ...run, status: 'undone' });
    return { undone, conflict: null };
  }

  /**
   * ONE COMMAND: plans every fixable open issue; with apply, applies them one by one (re-planned
   * right before each apply, so fixes in the same file chain), verifies, rolls back failures.
   */
  async fixAll(opts: FixAllOptions): Promise<FixAllReport> {
    const report: FixAllReport = {
      runId: null,
      dryRun: !opts.apply,
      plans: [],
      fixes: [],
      filesChanged: [],
      manual: [],
      needsAi: [],
    };
    const candidates = this.sort(opts.severity).filter((issue) => this.triage(issue, report));
    if (!opts.apply) {
      report.plans = candidates.flatMap((issue) => this.tryPreview(issue, report));
      report.filesChanged = [...new Set(report.plans.flatMap((p) => p.files))];
      return report;
    }
    let run = await this.putRun(newRun(candidates.length, this.now()));
    report.runId = run.id;
    await this.hooks.baseline();
    const files = new Set<string>();
    try {
      for (const issue of candidates) {
        const plan = this.tryPreview(issue, report)[0];
        if (plan !== undefined) {
          if (run.fix_ids.length >= MAX_FIXES) {
            // The store keeps MAX_FIXES records; more would make the run impossible to undo.
            report.needsAi.push({
              issue,
              reason: `Skipped: run limit of ${String(MAX_FIXES)} fixes.`,
            });
          } else if (new Set([...files, ...plan.files]).size > MAX_FIX_FILES) {
            report.needsAi.push({
              issue,
              reason: `Skipped: run limit of ${String(MAX_FIX_FILES)} files.`,
            });
          } else {
            const fix = await this.apply(plan, run.id);
            report.fixes.push(fix);
            if (APPLIED.has(fix.status)) for (const f of plan.files) files.add(f);
            run = { ...run, fix_ids: [...run.fix_ids, fix.id] };
          }
        }
        run = await this.putRun({ ...run, done: run.done + 1 });
      }
    } finally {
      // A thrown error (e.g. the store) must not leave the run "running" forever.
      report.filesChanged = [...files];
      await this.putRun({ ...run, status: 'done', finished_at: iso(this.now()) });
    }
    return report;
  }

  private sort(min: Severity | undefined): Issue[] {
    const limit = min === undefined ? Infinity : SEVERITY_RANK[min];
    return this.hooks
      .listIssues()
      .filter((i) => OPEN.has(i.status) && SEVERITY_RANK[i.severity] <= limit)
      .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  }

  /** True when the issue has a deterministic fixer; otherwise files it under manual / needsAi. */
  private triage(issue: Issue, report: FixAllReport): boolean {
    if (isLeakedSecret(issue)) {
      report.manual.push({ issue, reason: ROTATE_FIRST });
      return false;
    }
    if (fixerFor(issue) !== null) return true;
    const bucket = issue.fix_kind === 'manual' ? report.manual : report.needsAi;
    bucket.push({ issue, reason: issue.fix_hint });
    return false;
  }

  private tryPreview(issue: Issue, report: FixAllReport): Plan[] {
    try {
      return [this.preview(issue)];
    } catch (error) {
      if (!(error instanceof FixItBroError)) throw error;
      report.needsAi.push({ issue, reason: error.message });
      return [];
    }
  }

  private async putFix(fix: Fix): Promise<Fix> {
    const stored = await this.store.putFix({ ...fix, updated_at: iso(this.now()) });
    this.bus.emit({ type: 'fix.updated', fix: stored });
    return stored;
  }

  private async putRun(run: FixRun): Promise<FixRun> {
    const stored = await this.store.putFixRun(run);
    this.bus.emit({ type: 'fix_run.updated', run: stored });
    return stored;
  }
}

interface Write {
  path: string;
  abs: string;
  /** Original bytes, or null when the file is created. */
  before: Buffer | null;
  after: string;
}

function refuseSecret(issue: Issue): void {
  if (isLeakedSecret(issue)) throw new FixRefusedError(ROTATE_FIRST);
}

function refuseStale(hash: string, edits: readonly PlannedEdit[]): void {
  if (edits.some((e) => e.baseHash !== hash)) throw new FixRefusedError('File changed, re-plan.');
}

/** Added plus removed lines of a unified diff (headers excluded). */
function changedLines(diff: string): number {
  return diff
    .split('\n')
    .filter((l) => /^[+-]/.test(l) && !l.startsWith('+++') && !l.startsWith('---')).length;
}

function groupByFile(edits: readonly PlannedEdit[]): Map<string, PlannedEdit[]> {
  const files = new Map<string, PlannedEdit[]>();
  for (const e of edits) files.set(e.path, [...(files.get(e.path) ?? []), e]);
  return files;
}

function hashOf(abs: string): string {
  return existsSync(abs) ? sha256(readFileSync(abs)) : ABSENT_HASH;
}

async function restore(abs: string, original: Buffer | null): Promise<void> {
  if (original === null) await rm(abs, { force: true });
  else await atomicWriteFile(abs, original);
}

/** `.fixitbro/` ignores itself, so backups never get committed in the user's project. */
function ensureIgnored(dir: string): void {
  const ignore = join(dir, '.gitignore');
  if (!existsSync(ignore)) writeFileSync(ignore, '*\n', { mode: 0o600 });
}

function verifyFailure(r: VerifyResult, needsRestart: boolean): string | null {
  if (r.newSevere.length > 0)
    return `The fix created new High/Critical issues: ${r.newSevere.join('; ')}.`;
  if (r.commandFailure !== null) return r.commandFailure;
  if (!r.cleared && !needsRestart) return 'The issue is still there after the fix.';
  return null;
}

function newFix(plan: Plan, runId: string | null, writes: readonly Write[], now: number): Fix {
  const id = randomUUID();
  return {
    id,
    issue_id: plan.issueId,
    run_id: runId,
    plan_id: plan.planId,
    source: plan.source,
    summary: plan.summary,
    risk: plan.risk,
    needs_review: plan.needsReview,
    diff: plan.diff,
    files: writes.map((w) => ({
      path: w.path,
      before: w.before === null ? ABSENT_HASH : sha256(w.before),
      after: null,
    })),
    backup_path: `.fixitbro/backups/${id}`,
    status: 'fixing',
    step: 'Backing up',
    reason: null,
    created_at: iso(now),
    updated_at: iso(now),
  };
}

function newRun(total: number, now: number): FixRun {
  return {
    id: randomUUID(),
    status: 'running',
    total,
    done: 0,
    fix_ids: [],
    started_at: iso(now),
    finished_at: null,
  };
}

const iso = (ms: number): string => new Date(ms).toISOString();

function errorText(error: unknown): string {
  return error instanceof FixItBroError ? error.message : 'Unexpected error while writing.';
}
