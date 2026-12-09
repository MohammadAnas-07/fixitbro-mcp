import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  IssueStatusSchema,
  redact,
  SeveritySchema,
  type Config,
  type Issue,
  type IssueStatus,
  type Logger,
  type Run,
} from '@fixitbro/shared';
import { BrowserDriver } from './browser/driver.js';
import { withTimeout } from './timeout.js';
import { ConsoleCollector } from './collectors/console.js';
import { NetworkCollector } from './collectors/network.js';
import { detectServerErrors, ServerLogs, type LogLine } from './collectors/serverLogs.js';
import { FixItBroError, TargetUnreachableError } from './errors.js';
import { EventBus } from './events/bus.js';
import { readProjectFile, type FileWindow } from './files/fileReader.js';
import { FixEngine, type VerifyResult } from './fixer/engine.js';
import { fixerFor } from './fixer/fixers/index.js';
import { suggestFix, type FixSuggestion } from './fixer/suggest.js';
import { buildIssue, dedupe, type IssueDraft } from './issues/build.js';
import type { RawEvent } from './issues/raw.js';
import type { MapContext } from './issues/stack.js';
import type { CommandRunner, ScanContext, ScannerName } from './scanners/context.js';
import { LocalFetcher } from './scanners/fetcher.js';
import { runScanners, SCANNERS, scannersFor, type ScanGroup } from './scanners/index.js';
import { runCommand } from './scanners/runCommand.js';
import { PageRecorder, takeSnapshot, type PageSnapshot } from './scanners/snapshot.js';
import { JsonStore } from './store/jsonStore.js';

export interface CollectOptions {
  /** Reload TARGET_URL first. The page is always loaded if it is not open yet. */
  reload: boolean;
  /** Extra time to wait for late errors after load. */
  waitMs: number;
}

export interface CheckResult {
  checked: { issue: Issue; fixed: boolean }[];
  newIssues: Issue[];
}

export interface ScanOptions {
  /** The tool call passed confirm: true (network audit still needs ALLOW_NETWORK_AUDIT). */
  confirm: boolean;
}

export interface ScanReport {
  run: Run;
  issues: Issue[];
  notes: string[];
  durationMs: number;
}

/** Settle time after load so late fetches and console output land in the snapshot. */
const SCAN_SETTLE_MS = 500;

export interface FixReport {
  issue: Issue;
  window: FileWindow | null;
  suggestion: FixSuggestion;
}

const OPEN: ReadonlySet<IssueStatus> = new Set(['found', 'fixing', 'fixed', 'failed']);
const VERIFY_OUTPUT_CHARS = 400;
/** Same wait for late console errors in the pre-fix baseline and the post-fix re-check. */
const FIX_SETTLE_MS = 500;

export interface SessionOptions {
  /** Runs programs (git reads, audits, VERIFY_COMMAND). Injected by tests. */
  run?: CommandRunner;
  /** Longest one scanner or the page snapshot may take. Lowered by tests. */
  stepTimeoutMs?: number;
  /** Longest one page navigation may take (default 15 s). Lowered by tests. */
  navTimeoutMs?: number;
}

/** Default cap for one scan step (one scanner, or loading + snapshotting the page). */
const STEP_TIMEOUT_MS = 60_000;

/** One debugging session: browser + server logs + store + event bus. */
export class Session {
  readonly bus: EventBus;
  readonly store: JsonStore;
  readonly logs: ServerLogs;
  readonly fixes: FixEngine;
  private readonly driver: BrowserDriver;
  private readonly console: ConsoleCollector;
  private readonly network: NetworkCollector;
  private readonly recorder = new PageRecorder();
  private readonly ctx: MapContext;
  private readonly stepTimeoutMs: number;
  private readonly run: CommandRunner;
  private lock: Promise<unknown> = Promise.resolve();
  /** Runs started and not finished yet (in memory: a crashed process leaves no stale entries). */
  private readonly activeRuns = new Set<string>();

  constructor(
    private readonly config: Config,
    private readonly logger: Logger,
    opts: SessionOptions = {},
  ) {
    this.run = opts.run ?? runCommand;
    this.stepTimeoutMs = opts.stepTimeoutMs ?? STEP_TIMEOUT_MS;
    this.ctx = { projectRoot: config.projectRoot, targetOrigin: new URL(config.targetUrl).origin };
    this.bus = new EventBus((error) => {
      logger.error('event handler failed', { error });
    });
    this.store = new JsonStore(join(config.projectRoot, '.fixitbro'), logger);
    this.logs = new ServerLogs(
      { devCommand: config.devCommand, logFile: config.logFile, cwd: config.projectRoot },
      logger,
    );
    const onInvalid = (what: string): void => {
      logger.debug('ignored malformed CDP event', { what });
    };
    this.console = new ConsoleCollector(onInvalid);
    this.network = new NetworkCollector(onInvalid);
    this.driver = new BrowserDriver(
      config,
      async (cdp, page) => {
        this.recorder.attach(page);
        this.console.attach(cdp);
        await this.network.attach(cdp);
      },
      logger,
      {
        ...(opts.navTimeoutMs === undefined ? {} : { navTimeoutMs: opts.navTimeoutMs }),
        // Refused loads while the dev server starts are not app failures: drop them.
        onRetry: () => {
          this.console.reset();
          this.network.reset();
        },
      },
    );
    this.fixes = new FixEngine(
      config.projectRoot,
      this.store,
      this.bus,
      {
        verify: (issue, step) => this.verifyFix(issue, step),
        baseline: async () => {
          await this.collectBrowser({ reload: true, waitMs: FIX_SETTLE_MS });
          await this.collectServer();
        },
        getIssue: (id) => this.getIssue(id),
        listIssues: () => this.store.listIssues(),
        setIssueStatus: async (id, status) => {
          await this.exclusive(() => this.setStatus(this.getIssue(id), status));
        },
      },
      logger,
    );
  }

  /** A fix, fix_all or undo is running. */
  get fixing(): boolean {
    return this.fixes.fixing;
  }

  get targetUrl(): string {
    return this.config.targetUrl;
  }

  get projectRoot(): string {
    return this.config.projectRoot;
  }

  /** True while any run (scan or collect) is in progress. */
  get scanning(): boolean {
    return this.activeRuns.size > 0;
  }

  get offTarget(): readonly string[] {
    return this.driver.offTarget;
  }

  /** PID of the browser FixItBro launched (null in attach mode or before launch). For tests. */
  browserPid(): Promise<number | null> {
    return this.driver.browserPid();
  }

  async start(): Promise<void> {
    await this.store.load();
    await this.fixes.recoverInterrupted();
    await this.store.prune();
    this.logs.start();
  }

  async close(): Promise<void> {
    await Promise.all([this.logs.stop(), this.driver.close()]);
  }

  /** Loads (or keeps) the target page, collects console + network failures, stores them as one run. */
  collectBrowser(opts: CollectOptions): Promise<Issue[]> {
    return this.exclusive(async () => {
      if (opts.reload || !this.driver.isOnTarget()) {
        this.console.reset();
        this.network.reset();
        await this.driver.load();
      }
      if (opts.waitMs > 0) await new Promise((r) => setTimeout(r, opts.waitMs));
      const raw: RawEvent[] = [...this.console.drain(), ...this.network.drain()];
      return this.record(raw);
    });
  }

  /** Detects errors in server output (all buffered lines by default) and stores them. */
  collectServer(lines: readonly LogLine[] = this.logs.all()): Promise<Issue[]> {
    return this.exclusive(() => this.record(detectServerErrors(lines)));
  }

  /** Runs a scanner group as one run: one page load, one response cache, findings deduped by fingerprint. */
  scan(group: ScanGroup, opts: ScanOptions): Promise<ScanReport> {
    return this.exclusive(async () => {
      const started = Date.now();
      const networkAudit = this.config.allowNetworkAudit && opts.confirm;
      await this.driver.probe(); // Scanners probe the address the dev server answers on.
      const ctx = this.scanContext(networkAudit);
      const names = scannersFor(group, networkAudit);
      const run = await this.startRun();
      let drafts: IssueDraft[];
      try {
        // Load the page first: it waits for the dev server, so HTTP probes do not race its startup.
        if (names.some((n) => SCANNERS[n].usesTarget)) await ctx.page();
        drafts = (
          await runScanners(names, ctx, this.logger, this.stepTimeoutMs, (scanner, done, total) => {
            this.bus.emit({ type: 'scan.progress', run_id: run.id, scanner, done, total });
          })
        ).drafts;
      } catch (error) {
        if (error instanceof TargetUnreachableError) {
          this.bus.emit({
            type: 'target.offline',
            target_url: this.config.targetUrl,
            reason: error.message,
          });
        }
        await this.finishRun(run, 'failed', []);
        throw error;
      }
      const { issues, run: done } = await this.recordInto(run, drafts);
      return { run: done, issues, notes: ctx.notes, durationMs: Date.now() - started };
    });
  }

  /** Ignore hides an issue from open lists and survives re-scans; un-ignore reopens it as found. */
  setIgnored(id: string, ignored: boolean): Promise<Issue> {
    return this.exclusive(() => this.setStatus(this.getIssue(id), ignored ? 'ignored' : 'found'));
  }

  /** Fresh context per run. The page is loaded once, on first use. */
  private scanContext(networkAudit: boolean): ScanContext {
    let snapshot: Promise<PageSnapshot> | null = null;
    return {
      targetUrl: this.driver.targetUrl,
      projectRoot: this.config.projectRoot,
      page: () => (snapshot ??= this.loadSnapshot()),
      fetch: new LocalFetcher(this.driver.targetUrl),
      networkAudit,
      run: this.run,
      notes: [],
    };
  }

  private loadSnapshot(): Promise<PageSnapshot> {
    const work = async () => {
      this.recorder.reset();
      this.console.reset();
      this.network.reset();
      await this.driver.load();
      await new Promise((r) => setTimeout(r, SCAN_SETTLE_MS));
      return takeSnapshot(this.driver.currentPage(), this.recorder);
    };
    // A page stuck in a loop never answers evaluate(): drop it so the next scan starts fresh.
    return withTimeout(work(), this.stepTimeoutMs, 'Loading the page', () => {
      this.driver.discardPage();
    });
  }

  getIssue(id: string): Issue {
    const issue = this.store.getIssue(id);
    if (issue === undefined) throw new FixItBroError('Issue not found.');
    return issue;
  }

  /** Reads the code around an issue and suggests a fix. Never writes. */
  async readForFix(id: string): Promise<FixReport> {
    const found = this.getIssue(id);
    const window =
      found.file === null
        ? null
        : readProjectFile(this.config.projectRoot, found.file, found.line ?? 1);
    const suggestion = suggestFix(found, window);
    const issue = await this.exclusive(async () => {
      const stored = await this.store.putIssue({ ...this.getIssue(id), suggestion });
      this.bus.emit({ type: 'issue.updated', issue: stored });
      return stored;
    });
    return { issue, window, suggestion };
  }

  /** Reloads, re-collects and compares fingerprints for one issue or all open ones. */
  async checkIfFixed(id: string | undefined, waitMs: number): Promise<CheckResult> {
    // Let the dev server's hot reload settle first, or the re-check sees the old code.
    if (this.config.hmrSettleMs > 0) await sleep(this.config.hmrSettleMs);
    const targets =
      id === undefined
        ? this.store.listIssues().filter((i) => OPEN.has(i.status))
        : [this.getIssue(id)];
    const known = new Set(this.store.listIssues().map((i) => i.fingerprint));
    const cursor = this.logs.cursor();
    const browser = await this.collectBrowser({ reload: true, waitMs });
    const server = await this.collectServer(this.logs.since(cursor));
    const scanned = await this.rescan(targets);
    const fresh = [...browser, ...server, ...scanned.issues];
    const seen = new Set(fresh.map((i) => i.fingerprint));
    const checked: CheckResult['checked'] = [];
    for (const target of targets) {
      // Not re-checked (scanner failed, or an audit advisory without a fresh confirm): never "fixed".
      if (scanned.unchecked.has(target.id)) {
        checked.push({ issue: target, fixed: false });
        continue;
      }
      const fixed = !seen.has(target.fingerprint);
      const issue = await this.setStatus(this.getIssue(target.id), fixed ? 'verified' : 'failed');
      checked.push({ issue, fixed });
    }
    return { checked, newIssues: fresh.filter((i) => !known.has(i.fingerprint)) };
  }

  /** Fix verification: re-check the one issue, then VERIFY_COMMAND (args array, no shell). */
  private async verifyFix(
    issue: Issue,
    step: (text: string) => Promise<void>,
  ): Promise<VerifyResult> {
    const check = await this.checkIfFixed(issue.id, FIX_SETTLE_MS);
    const cleared = check.checked.some((c) => c.issue.id === issue.id && c.fixed);
    const newSevere = check.newIssues
      .filter((i) => i.severity === 'critical' || i.severity === 'high')
      .map((i) => i.title);
    const command = this.config.verifyCommand;
    if (command === null || newSevere.length > 0)
      return { cleared, newSevere, commandFailure: null };
    await step('Verifying');
    const [program = '', ...args] = command;
    const result = await this.run(program, args, this.config.projectRoot);
    const commandFailure =
      result.code === 0
        ? null
        : `VERIFY_COMMAND (${command.join(' ')}) failed${result.code === null ? ' to run' : ` with exit code ${String(result.code)}`}: ${redact(result.stdout.trim().slice(-VERIFY_OUTPUT_CHARS))}`;
    return { cleared, newSevere, commandFailure };
  }

  /**
   * Re-runs the scanners that produced the given issues (none for console/network/server issues).
   * The dependency audit stays off (it needs a fresh confirm); its offline checks still run.
   */
  private async rescan(
    targets: readonly Issue[],
  ): Promise<{ issues: Issue[]; unchecked: Set<string> }> {
    const scannerOf = (t: Issue): ScannerName | null => {
      const name = t.details['scanner'];
      return typeof name === 'string' && Object.hasOwn(SCANNERS, name)
        ? (name as ScannerName)
        : null;
    };
    const names = new Set(targets.map(scannerOf).filter((n) => n !== null));
    if (names.size === 0) return { issues: [], unchecked: new Set() };
    const { issues, failed } = await this.exclusive(async () => {
      const run = await runScanners(
        [...names],
        this.scanContext(false),
        this.logger,
        this.stepTimeoutMs,
      );
      return { issues: (await this.recordDrafts(run.drafts)).issues, failed: run.failed };
    });
    const unchecked = new Set(
      targets
        .filter((t) => {
          const name = scannerOf(t);
          return name !== null && (failed.includes(name) || t.details['rule'] === 'audit');
        })
        .map((t) => t.id),
    );
    return { issues, unchecked };
  }

  private async record(raw: RawEvent[]): Promise<Issue[]> {
    return (await this.recordDrafts(raw.map((e) => buildIssue(e, this.ctx)))).issues;
  }

  private async recordDrafts(
    drafts: readonly IssueDraft[],
  ): Promise<{ run: Run; issues: Issue[] }> {
    return this.recordInto(await this.startRun(), drafts);
  }

  private async recordInto(
    run: Run,
    drafts: readonly IssueDraft[],
  ): Promise<{ run: Run; issues: Issue[] }> {
    const issues: Issue[] = [];
    try {
      for (const { draft, count } of dedupe(drafts)) {
        issues.push(await this.upsert(draft, count, run.id));
      }
      return { run: await this.finishRun(run, 'done', issues), issues };
    } catch (error) {
      await this.finishRun(run, 'failed', issues);
      throw error;
    }
  }

  private async upsert(draft: IssueDraft, count: number, runId: string): Promise<Issue> {
    const now = new Date().toISOString();
    const prev = this.store.findByFingerprint(draft.fingerprint);
    const { evidence, ...fields } = draft;
    const built: Issue = {
      ...fields,
      id: prev?.id ?? randomUUID(),
      run_id: runId,
      evidence_redacted: evidence,
      // A verified or ignored issue that shows up again is open again (ignored stays ignored).
      status: prev === undefined || prev.status === 'verified' ? 'found' : prev.status,
      count,
      created_at: prev?.created_at ?? now,
      updated_at: now,
    };
    const stored = await this.store.putIssue({ ...built, fix_kind: this.fixKindOf(built) });
    await this.store.addEvidence(stored.id, evidence);
    this.bus.emit({ type: prev === undefined ? 'issue.found' : 'issue.updated', issue: stored });
    return stored;
  }

  /**
   * Scanners mark framework-dependent fixes (source maps, security headers) assisted/manual. When a
   * deterministic fixer can plan the change in this project, it is an autofix here.
   */
  /**
   * The label must match what apply_fix will do: probe the fixer. A scanner "autofix" whose plan
   * is refused here (e.g. the <img> is in JSX, not the HTML entry) becomes "assisted"; a scanner
   * "assisted"/"manual" whose plan works becomes "autofix".
   */
  private fixKindOf(issue: Issue): Issue['fix_kind'] {
    const fixer = fixerFor(issue);
    if (fixer === null) return issue.fix_kind;
    try {
      fixer.plan(issue, this.config.projectRoot);
      return 'autofix';
    } catch (error) {
      if (!(error instanceof FixItBroError)) this.logger.debug('fix probe failed', { error });
      return issue.fix_kind === 'autofix' ? 'assisted' : issue.fix_kind;
    }
  }

  private async setStatus(issue: Issue, status: IssueStatus): Promise<Issue> {
    const stored = await this.store.putIssue({
      ...issue,
      status,
      updated_at: new Date().toISOString(),
    });
    this.bus.emit({ type: 'issue.updated', issue: stored });
    return stored;
  }

  private async startRun(): Promise<Run> {
    const run: Run = {
      id: randomUUID(),
      target_url: this.config.targetUrl,
      started_at: new Date().toISOString(),
      finished_at: null,
      status: 'running',
      summary: summarize([]),
    };
    this.activeRuns.add(run.id);
    await this.store.putRun(run);
    this.bus.emit({ type: 'scan.started', run });
    return run;
  }

  private async finishRun(run: Run, status: Run['status'], issues: Issue[]): Promise<Run> {
    const done: Run = {
      ...run,
      status,
      finished_at: new Date().toISOString(),
      summary: summarize(issues),
    };
    try {
      await this.store.putRun(done);
    } finally {
      this.activeRuns.delete(run.id);
    }
    this.bus.emit({ type: 'scan.finished', run: done });
    return done;
  }

  /** Serializes browser and store work so concurrent tool calls do not interleave. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(fn, fn);
    this.lock = next.catch(() => undefined);
    return next;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function summarize(issues: readonly Issue[]): Run['summary'] {
  const zero = <K extends string>(keys: readonly K[]) =>
    Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  const summary = {
    by_severity: zero(SeveritySchema.options),
    by_status: zero(IssueStatusSchema.options),
  };
  for (const i of issues) {
    summary.by_severity[i.severity] += 1;
    summary.by_status[i.status] += 1;
  }
  return summary;
}
