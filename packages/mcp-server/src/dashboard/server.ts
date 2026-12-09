import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  FixBusyError,
  FixItBroError,
  type FixAllReport,
  type Plan,
  type Session,
} from '@fixitbro/core';
import {
  DashboardStateSchema,
  EventSchema,
  countIssues,
  type FixAllPreview,
  type FixPlanView,
  redact,
  redactValue,
  type DashboardState,
  type FixItBroEvent,
  type Logger,
  PromptKindSchema,
} from '@fixitbro/shared';
import { z } from 'zod';
import { fixPrompt } from '../fixPrompt.js';
import { hasToken, isTrustedRequest, newToken, setSecurityHeaders } from './security.js';
import { EventStream } from './sse.js';
import { readStatic } from './static.js';

export const HOST = '127.0.0.1';
const MAX_BODY = 4096;
const RECENT_RUNS = 20;
const RECENT_FIXES = 100;
/** Built dashboard: `ui/` next to the bundle in the published package, else apps/dashboard/dist in the repo. */
const BUNDLED_STATIC = fileURLToPath(new URL('./ui/', import.meta.url));
const DEFAULT_STATIC = existsSync(`${BUNDLED_STATIC}index.html`)
  ? BUNDLED_STATIC
  : fileURLToPath(new URL('../../../../apps/dashboard/dist/', import.meta.url));

export interface DashboardOptions {
  session: Session;
  logger: Logger;
  /** Preferred port; a random free port is used when it is busy. 0 = random. */
  port: number;
  /** Built dashboard (apps/dashboard/dist). */
  staticDir?: string;
  /** Minimum time between dashboard-started scans. */
  scanCooldownMs?: number;
  maxClients?: number;
  heartbeatMs?: number;
  /** What Re-scan runs. Default: the full scan, network audit off. */
  startScan?: () => Promise<unknown>;
}

const EVENT_TYPES = EventSchema.options.map((o) => o.shape.type.value);
const ScanBody = z.strictObject({});
const IgnoreBody = z.strictObject({ ignored: z.boolean() });
const IssueId = z.uuid();
const DryRunBody = z.strictObject({});
// The dashboard can only apply plans the engine made; it never sends raw edits.
const FixBody = z.strictObject({ planId: z.uuid() });
const FixAllBody = z.strictObject({ confirm: z.boolean() });
const UndoBody = z.strictObject({});
const PromptBody = z.strictObject({
  kind: PromptKindSchema,
  findingIds: z.array(z.uuid()).min(1).max(50).optional(),
});
/** Fix endpoints: at most this many requests per window. */
const FIX_RATE = { max: 20, windowMs: 10_000 };

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}

/**
 * Dashboard HTTP + SSE server. Separate from the MCP tools; bound to 127.0.0.1 only.
 * Never writes to stdout (MCP stdio owns it); logs go through the stderr logger.
 */
export class DashboardServer {
  readonly token = newToken();
  private readonly stream: EventStream;
  private readonly unsubscribe: (() => void)[];
  private scanning: boolean;
  private lastScanAt = 0;
  private fixRequests: number[] = [];
  private server: Server | null = null;
  port = 0;

  private constructor(private readonly opts: DashboardOptions) {
    this.stream = new EventStream(opts.maxClients ?? 8, opts.heartbeatMs ?? 15_000);
    const bus = opts.session.bus;
    // A scan started before this server subscribed (e.g. an MCP scan) has no scan.started for us.
    this.scanning = opts.session.scanning;
    this.unsubscribe = EVENT_TYPES.map((type) =>
      bus.on(type, (event: FixItBroEvent) => {
        if (event.type === 'scan.started') this.scanning = true;
        if (event.type === 'scan.finished') this.scanning = false;
        this.stream.publish(event);
      }),
    );
  }

  static async start(opts: DashboardOptions): Promise<DashboardServer> {
    const dash = new DashboardServer(opts);
    await dash.listen();
    return dash;
  }

  /** The address the socket is actually bound to. */
  get address(): string | null {
    const info = this.server?.address();
    return typeof info === 'object' && info !== null ? info.address : null;
  }

  /** Open this; the page reads the token from the fragment, which never reaches the server. */
  get url(): string {
    return `http://${HOST}:${String(this.port)}/#token=${this.token}`;
  }

  async close(): Promise<void> {
    for (const off of this.unsubscribe) off();
    this.stream.close();
    const server = this.server;
    this.server = null;
    if (server === null) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }

  private async listen(): Promise<void> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch((error: unknown) => {
        this.fail(res, error);
      });
    });
    server.headersTimeout = 10_000;
    server.requestTimeout = 15_000;
    this.server = server;
    try {
      await bind(server, this.opts.port);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      this.opts.logger.warn('dashboard port busy, using a random port', { port: this.opts.port });
      await bind(server, 0);
    }
    this.port = (server.address() as AddressInfo).port;
    this.opts.logger.info('dashboard listening', { url: `http://${HOST}:${String(this.port)}/` });
  }

  /** Generic error bodies only; details go to the stderr log. */
  private fail(res: ServerResponse, error: unknown): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (error instanceof HttpError) {
      for (const [k, v] of Object.entries(error.headers)) res.setHeader(k, v);
      sendJson(res, error.status, { error: error.message });
      return;
    }
    this.opts.logger.error('dashboard request failed', { error });
    sendJson(res, 500, { error: 'Internal error' });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    setSecurityHeaders(res);
    if (!isTrustedRequest(req, this.port)) throw new HttpError(403, 'Forbidden');
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    if (!path.startsWith('/api/')) return this.serveStatic(req, res, path);
    res.setHeader('Cache-Control', 'no-store');
    if (!hasToken(req, this.token)) throw new HttpError(401, 'Unauthorized');
    const route = `${req.method ?? ''} ${path}`;
    if (route === 'GET /api/state') {
      sendJson(res, 200, this.state());
      return;
    }
    if (route === 'GET /api/events') {
      this.events(req, res);
      return;
    }
    if (route === 'POST /api/scan') return this.scan(req, res);
    if (route === 'POST /api/prompt') return this.prompt(req, res);
    const ignore = /^POST \/api\/issues\/([^/]+)\/ignore$/.exec(route);
    if (ignore?.[1] !== undefined) return this.ignore(req, res, ignore[1]);
    const fix =
      /^POST \/api\/(?:issues\/([^/]+)\/(fix|dry-run)|fixes\/([^/]+)\/undo|fix-all)$/.exec(route);
    if (fix !== null) {
      this.limitFixRate();
      if (fix[2] === 'dry-run') return this.dryRun(req, res, fix[1] ?? '');
      if (fix[2] === 'fix') return this.fix(req, res, fix[1] ?? '');
      if (fix[3] !== undefined) return this.undo(req, res, fix[3]);
      return this.fixAll(req, res);
    }
    throw new HttpError(404, 'Not found');
  }

  private async serveStatic(req: IncomingMessage, res: ServerResponse, path: string) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(404, 'Not found');
    const file = await readStatic(this.opts.staticDir ?? DEFAULT_STATIC, path);
    if (file === null) throw new HttpError(404, 'Not found');
    const immutable = path.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': file.type,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : file.body);
  }

  private state(): DashboardState {
    const { session } = this.opts;
    const issues = session.store.listIssues();
    return DashboardStateSchema.parse(
      redactValue({
        target_url: session.targetUrl,
        scanning: this.scanning,
        last_event_id: this.stream.lastId,
        runs: session.store.listRuns().slice(-RECENT_RUNS).reverse(),
        issues,
        counts: countIssues(issues),
        fixing: session.fixing,
        fixes: session.store.listFixes().slice(-RECENT_FIXES).reverse(),
        fix_runs: session.store.listFixRuns().slice(-RECENT_RUNS).reverse(),
      }),
    );
  }

  private events(req: IncomingMessage, res: ServerResponse): void {
    if (this.stream.full) throw new HttpError(503, 'Too many connections');
    const lastId = req.headers['last-event-id'];
    this.stream.attach(res, typeof lastId === 'string' ? lastId : undefined);
  }

  private async scan(req: IncomingMessage, res: ServerResponse): Promise<void> {
    parseBody(ScanBody, await readJson(req));
    if (this.scanning) throw new HttpError(409, 'Scan already running');
    const cooldown = this.opts.scanCooldownMs ?? 10_000;
    const wait = this.lastScanAt + cooldown - Date.now();
    if (wait > 0) {
      throw new HttpError(429, 'Too many scans', { 'Retry-After': String(Math.ceil(wait / 1000)) });
    }
    this.lastScanAt = Date.now();
    this.scanning = true;
    const run = this.opts.startScan ?? (() => this.opts.session.scan('full', { confirm: false }));
    run()
      .catch((error: unknown) => {
        this.opts.logger.warn('dashboard scan failed', { error });
      })
      .finally(() => {
        this.scanning = false;
      });
    sendJson(res, 202, { accepted: true });
  }

  private limitFixRate(): void {
    const now = Date.now();
    this.fixRequests = this.fixRequests.filter((t) => now - t < FIX_RATE.windowMs);
    const oldest = this.fixRequests[0];
    if (oldest !== undefined && this.fixRequests.length >= FIX_RATE.max) {
      const wait = Math.max(1, Math.ceil((oldest + FIX_RATE.windowMs - now) / 1000));
      throw new HttpError(429, 'Too many requests', { 'Retry-After': String(wait) });
    }
    this.fixRequests.push(now);
  }

  private async dryRun(req: IncomingMessage, res: ServerResponse, rawId: string): Promise<void> {
    parseBody(DryRunBody, await readJson(req));
    const id = parseId(rawId);
    const plan = fixCall(() => {
      const { session } = this.opts;
      return session.fixes.preview(session.getIssue(id));
    });
    sendJson(res, 200, { plan: redactValue(planJson(plan)) });
  }

  /** Applies a stored plan in the background; progress arrives as fix.updated events. */
  private async fix(req: IncomingMessage, res: ServerResponse, rawId: string): Promise<void> {
    const body = parseBody(FixBody, await readJson(req));
    const id = parseId(rawId);
    const { session } = this.opts;
    const plan = fixCall(() => session.fixes.getPlan(body.planId, id));
    this.background(() => session.fixes.apply(plan), id);
    sendJson(res, 202, { accepted: true });
  }

  /** confirm false: dry run (the plan list for the confirm dialog). true: applies in the background. */
  private async fixAll(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = parseBody(FixAllBody, await readJson(req));
    const { session } = this.opts;
    if (!body.confirm) {
      sendJson(res, 200, redactValue(fixAllJson(await session.fixes.fixAll({ apply: false }))));
      return;
    }
    this.background(() => session.fixes.fixAll({ apply: true }), null);
    sendJson(res, 202, { accepted: true });
  }

  /** Undoes one fix, or a whole fix_all run when the id is a run id. */
  private async undo(req: IncomingMessage, res: ServerResponse, rawId: string): Promise<void> {
    parseBody(UndoBody, await readJson(req));
    const id = parseId(rawId);
    const { fixes, store } = this.opts.session;
    if (fixes.fixing) throw new HttpError(409, new FixBusyError().message);
    const isRun = store.getFixRun(id) !== undefined;
    if (!isRun && store.getFix(id) === undefined) throw new HttpError(404, 'Not found');
    const result = await fixCallAsync(() =>
      fixes.exclusive(async () =>
        isRun ? fixes.undoRun(id) : { undone: [await fixes.undoFix(id)], conflict: null },
      ),
    );
    if (result.conflict !== null) throw new HttpError(409, result.conflict);
    sendJson(res, 200, { undone: result.undone.map((f) => f.id) });
  }

  /**
   * Starts a fix operation without waiting; a busy engine answers 409 right away. The 202 has gone
   * out already, so a rejection is reported to the UI as a fix.failed event.
   */
  private background(fn: () => Promise<unknown>, issueId: string | null): void {
    const { fixes, bus } = this.opts.session;
    if (fixes.fixing) throw new HttpError(409, new FixBusyError().message);
    // exclusive() marks the engine busy synchronously, before its first await.
    fixes.exclusive(fn).catch((error: unknown) => {
      this.opts.logger.warn('dashboard fix failed', { error });
      const reason =
        error instanceof FixItBroError ? error.message : 'Unexpected error; see the FixItBro log.';
      bus.emit({
        type: 'fix.failed',
        issue_id: issueId,
        reason: redact(reason).slice(0, 500),
        at: new Date().toISOString(),
      });
    });
  }

  /** Builds a fix prompt on request (same text as the get_fix_prompt tool) and its finding count. */
  private async prompt(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = parseBody(PromptBody, await readJson(req));
    try {
      sendJson(res, 200, fixPrompt(this.opts.session, body));
    } catch (error) {
      if (error instanceof FixItBroError) throw new HttpError(404, 'Not found');
      throw error;
    }
  }

  private async ignore(req: IncomingMessage, res: ServerResponse, rawId: string): Promise<void> {
    const body = parseBody(IgnoreBody, await readJson(req));
    const id = IssueId.safeParse(rawId);
    if (!id.success) throw new HttpError(400, 'Bad request');
    try {
      const issue = await this.opts.session.setIgnored(id.data, body.ignored);
      sendJson(res, 200, { issue: redactValue(issue) });
    } catch (error) {
      if (error instanceof FixItBroError) throw new HttpError(404, 'Not found');
      throw error;
    }
  }
}

function parseId(raw: string): string {
  const id = IssueId.safeParse(raw);
  if (!id.success) throw new HttpError(400, 'Bad request');
  return id.data;
}

/** FixItBro errors carry safe, user-facing messages (refusals, stale plans, missing issues). */
function toHttp(error: unknown): unknown {
  if (error instanceof FixBusyError) return new HttpError(409, error.message);
  if (error instanceof FixItBroError) {
    return new HttpError(/not found/i.test(error.message) ? 404 : 409, error.message);
  }
  return error;
}

function fixCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    throw toHttp(error);
  }
}

async function fixCallAsync<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw toHttp(error);
  }
}

function planJson(plan: Plan): FixPlanView {
  return {
    planId: plan.planId,
    issueId: plan.issueId,
    summary: plan.summary,
    risk: plan.risk,
    needs_review: plan.needsReview,
    needs_restart: plan.needsRestart,
    files: plan.files,
    diff: plan.diff,
  };
}

function fixAllJson(report: FixAllReport): FixAllPreview {
  const skipped = (list: FixAllReport['manual']) =>
    list.map((s) => ({ issueId: s.issue.id, title: s.issue.title, reason: s.reason }));
  return {
    plans: report.plans.map(planJson),
    files: report.filesChanged,
    manual: skipped(report.manual),
    needs_ai: skipped(report.needsAi),
  };
}

function bind(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const type = req.headers['content-type'] ?? '';
  if (!/^application\/json(;|$)/i.test(type)) throw new HttpError(415, 'Unsupported media type');
  const declared = Number(req.headers['content-length'] ?? 0);
  if (declared > MAX_BODY) throw new HttpError(413, 'Payload too large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Payload too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new HttpError(400, 'Bad request');
  }
}

function parseBody<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, 'Bad request');
  return parsed.data;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}
