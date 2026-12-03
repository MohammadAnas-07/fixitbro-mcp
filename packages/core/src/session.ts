import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  IssueStatusSchema,
  SeveritySchema,
  type Config,
  type Issue,
  type IssueStatus,
  type Logger,
  type Run,
} from '@fixitbro/shared';
import { BrowserDriver } from './browser/driver.js';
import { ConsoleCollector } from './collectors/console.js';
import { NetworkCollector } from './collectors/network.js';
import { detectServerErrors, ServerLogs, type LogLine } from './collectors/serverLogs.js';
import { FixItBroError } from './errors.js';
import { EventBus } from './events/bus.js';
import { readProjectFile, type FileWindow } from './files/fileReader.js';
import { suggestFix, type FixSuggestion } from './fixer/suggest.js';
import { buildIssue, dedupe, type IssueDraft } from './issues/build.js';
import type { RawEvent } from './issues/raw.js';
import type { MapContext } from './issues/stack.js';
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

export interface FixReport {
  issue: Issue;
  window: FileWindow | null;
  suggestion: FixSuggestion;
}

const OPEN: ReadonlySet<IssueStatus> = new Set(['found', 'fixing', 'fixed', 'failed']);

/** One debugging session: browser + server logs + store + event bus. */
export class Session {
  readonly bus: EventBus;
  readonly store: JsonStore;
  readonly logs: ServerLogs;
  private readonly driver: BrowserDriver;
  private readonly console: ConsoleCollector;
  private readonly network: NetworkCollector;
  private readonly ctx: MapContext;
  private lock: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly config: Config,
    logger: Logger,
  ) {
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
      async (cdp) => {
        this.console.attach(cdp);
        await this.network.attach(cdp);
      },
      logger,
    );
  }

  get offTarget(): readonly string[] {
    return this.driver.offTarget;
  }

  async start(): Promise<void> {
    await this.store.load();
    this.logs.start();
  }

  async close(): Promise<void> {
    this.logs.stop();
    await this.driver.close();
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

  getIssue(id: string): Issue {
    const issue = this.store.getIssue(id);
    if (issue === undefined) throw new FixItBroError('Issue not found.');
    return issue;
  }

  /** Reads the code around an issue and suggests a fix. Never writes. */
  readForFix(id: string): FixReport {
    const issue = this.getIssue(id);
    const window =
      issue.file === null
        ? null
        : readProjectFile(this.config.projectRoot, issue.file, issue.line ?? 1);
    return { issue, window, suggestion: suggestFix(issue, window) };
  }

  /** Reloads, re-collects and compares fingerprints for one issue or all open ones. */
  async checkIfFixed(id: string | undefined, waitMs: number): Promise<CheckResult> {
    const targets =
      id === undefined
        ? this.store.listIssues().filter((i) => OPEN.has(i.status))
        : [this.getIssue(id)];
    const known = new Set(this.store.listIssues().map((i) => i.fingerprint));
    const cursor = this.logs.cursor();
    const browser = await this.collectBrowser({ reload: true, waitMs });
    const server = await this.collectServer(this.logs.since(cursor));
    const fresh = [...browser, ...server];
    const seen = new Set(fresh.map((i) => i.fingerprint));
    const checked: CheckResult['checked'] = [];
    for (const target of targets) {
      const fixed = !seen.has(target.fingerprint);
      const issue = await this.setStatus(this.getIssue(target.id), fixed ? 'verified' : 'failed');
      checked.push({ issue, fixed });
    }
    return { checked, newIssues: fresh.filter((i) => !known.has(i.fingerprint)) };
  }

  private async record(raw: RawEvent[]): Promise<Issue[]> {
    const run = await this.startRun();
    const issues: Issue[] = [];
    try {
      for (const { draft, count } of dedupe(raw.map((e) => buildIssue(e, this.ctx)))) {
        issues.push(await this.upsert(draft, count, run.id));
      }
      await this.finishRun(run, 'done', issues);
    } catch (error) {
      await this.finishRun(run, 'failed', issues);
      throw error;
    }
    return issues;
  }

  private async upsert(draft: IssueDraft, count: number, runId: string): Promise<Issue> {
    const now = new Date().toISOString();
    const prev = this.store.findByFingerprint(draft.fingerprint);
    const { evidence, ...fields } = draft;
    const issue: Issue = {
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
    const stored = await this.store.putIssue(issue);
    await this.store.addEvidence(stored.id, evidence);
    this.bus.emit({ type: prev === undefined ? 'issue.found' : 'issue.updated', issue: stored });
    return stored;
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
    await this.store.putRun(run);
    this.bus.emit({ type: 'scan.started', run });
    return run;
  }

  private async finishRun(run: Run, status: Run['status'], issues: Issue[]): Promise<void> {
    const done: Run = {
      ...run,
      status,
      finished_at: new Date().toISOString(),
      summary: summarize(issues),
    };
    await this.store.putRun(done);
    this.bus.emit({ type: 'scan.finished', run: done });
  }

  /** Serializes browser and store work so concurrent tool calls do not interleave. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lock.then(fn, fn);
    this.lock = next.catch(() => undefined);
    return next;
  }
}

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
