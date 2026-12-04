import type { Issue } from '@fixitbro/shared';
import {
  SEVERITY_RANK,
  type FixSuggestion,
  type LogLine,
  type NetworkCause,
  type ScanGroup,
  type ScanReport,
  type Session,
} from '@fixitbro/core';
import { z } from 'zod';
import { untrusted, untrustedOrNull } from './untrusted.js';

export const MAX_ITEMS = 50;
const DEFAULT_WAIT_MS = 1000;
const MAX_WAIT_MS = 30_000;

export interface ToolDef<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  input: S;
  run: (session: Session, input: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
  /** Only for output built entirely by FixItBro (no project or page data), e.g. the dashboard token. */
  skipRedact?: true;
}

export interface ToolContext {
  /** Starts the dashboard on first use (or reuses it) and returns its URL with the token. */
  dashboardUrl: () => Promise<string>;
  /** Per MCP session. */
  state: { confirmedApply: boolean };
}

const collectInput = z.strictObject({
  reload: z.boolean().default(false).describe('Reload the target page first (default false).'),
  waitMs: z
    .number()
    .int()
    .min(0)
    .max(MAX_WAIT_MS)
    .default(DEFAULT_WAIT_MS)
    .describe('Extra wait for late errors after load, 0-30000 ms (default 1000).'),
});
const issueId = z
  .uuid()
  .describe('Issue id from get_console_errors, get_network_errors or get_server_logs.');

const define = <S extends z.ZodObject>(tool: ToolDef<S>): ToolDef => tool;

const scanInput = z.strictObject({});
const confirmInput = z.strictObject({
  confirm: z
    .boolean()
    .default(false)
    .describe(
      'Allow the network audit (npm/pnpm audit contacts the registry). Also needs ALLOW_NETWORK_AUDIT=true.',
    ),
});

const scanTool = (name: string, description: string, group: ScanGroup) =>
  define({
    name,
    description,
    input: scanInput,
    run: async (session) => scanResult(await session.scan(group, { confirm: false })),
  });

export const TOOLS: ToolDef[] = [
  define({
    name: 'get_console_errors',
    description:
      'Use first when the localhost app shows a blank page, broken UI or a JS error: returns browser console errors, uncaught exceptions and unhandled rejections with file:line.',
    input: collectInput,
    run: async (session, input) => {
      const issues = (await session.collectBrowser(input)).filter((i) => i.type === 'console');
      return withOffTarget(session, {
        total: issues.length,
        issues: cap(issues.map(consoleItem)),
      });
    },
  }),
  define({
    name: 'get_network_errors',
    description:
      'Use when data does not load or an API/asset fails: returns failed requests (4xx/5xx, CORS, timeouts, blocked) grouped by URL path with a likely-cause hint.',
    input: collectInput,
    run: async (session, input) => {
      const issues = (await session.collectBrowser(input)).filter((i) => i.type === 'network');
      const groups = groupByPath(issues);
      return withOffTarget(session, { total: issues.length, groups: cap(groups) });
    },
  }),
  define({
    name: 'get_server_logs',
    description:
      'Use when an API returns 500 or the dev server crashed: returns the last N dev-server log lines (redacted) plus detected errors (stack traces, EADDRINUSE, module not found, exit codes).',
    input: z.strictObject({
      lines: z
        .number()
        .int()
        .min(1)
        .max(100)
        .default(50)
        .describe('How many recent lines, 1-100 (default 50).'),
    }),
    run: async (session, input) => {
      const errors = await session.collectServer();
      return {
        source: session.logs.source,
        lines: session.logs.tail(input.lines).map((l) => untrusted(formatLine(l), 1000)),
        errors: cap(errors.map(serverItem)),
      };
    },
  }),
  define({
    name: 'read_file_and_fix',
    description:
      'Use after a get_* tool returned an issue id: reads the mapped source window (with line numbers) and returns the error plus a suggested fix as a diff. Read-only. To change the file, write exact-match edits and submit them with apply_fix.',
    input: z.strictObject({ issueId }),
    run: async (session, input) => {
      const { issue, window, suggestion } = await session.readForFix(input.issueId);
      if (window === null) {
        return {
          mapped: false,
          id: issue.id,
          error: untrusted(issue.title),
          reason:
            'This issue has no source file in PROJECT_ROOT (network call, bundled or external code).',
          fix: suggestionOut(suggestion),
        };
      }
      return {
        mapped: true,
        id: issue.id,
        file: untrusted(window.file),
        line: window.line,
        error: untrusted(issue.title),
        code: untrusted(window.code, 20_000),
        fix: suggestionOut(suggestion),
      };
    },
  }),
  define({
    name: 'check_if_fixed',
    description:
      'Use after editing code: reloads the target, re-collects console, network and new server-log errors, re-runs the scanners behind scan issues, and reports each issue as "fixed" or "still broken", plus new issues.',
    input: z.strictObject({
      issueId: issueId.optional().describe('Check one issue; omit to check all open issues.'),
    }),
    run: async (session, input) => {
      const result = await session.checkIfFixed(input.issueId, DEFAULT_WAIT_MS);
      return {
        checked: cap(
          result.checked.map(({ issue, fixed }) => ({
            id: issue.id,
            title: untrusted(issue.title),
            result: fixed ? 'fixed' : 'still broken',
          })),
        ),
        new_issues: cap(
          result.newIssues.map((i) => ({
            id: i.id,
            type: i.type,
            title: untrusted(i.title),
            file: untrustedOrNull(i.file),
            line: i.line,
          })),
        ),
      };
    },
  }),
  scanTool(
    'scan_security',
    'Use to check the localhost app for security problems before shipping: secrets in the browser, storage, bundles and project files, exposed /.env, /.git and source maps, missing security headers, weak cookie flags, CORS, and dev-only leftovers. Values are always redacted.',
    'security',
  ),
  scanTool(
    'scan_seo',
    'Use to check SEO and indexing of the target page: title, meta description, canonical, viewport, lang, h1 and heading order, Open Graph and Twitter tags, noindex, robots.txt, sitemap.xml, favicon, JSON-LD and broken internal links.',
    'seo',
  ),
  scanTool(
    'scan_assets',
    'Use to check images, fonts, CSS and JS of the target page: broken or oversized images, missing alt text, missing width/height, no lazy loading, old formats, failed asset loads and missing favicon.',
    'assets',
  ),
  define({
    name: 'scan_dependencies',
    description:
      'Use to check dependencies: lockfile present and no `*`/`latest` ranges (offline). The npm/pnpm audit runs only when ALLOW_NETWORK_AUDIT=true and confirm is true; otherwise it is skipped.',
    input: confirmInput,
    run: async (session, input) =>
      scanResult(await session.scan('dependencies', { confirm: input.confirm })),
  }),
  define({
    name: 'run_full_scan',
    description:
      'Use for a full health check of the localhost app: runs the security, SEO and asset scanners (dependency audit only when opted in) and returns counts by severity and category, the top 10 issues and the run id.',
    input: confirmInput,
    run: async (session, input) => {
      const report = await session.scan('full', { confirm: input.confirm });
      return {
        run_id: report.run.id,
        total: report.issues.length,
        duration_ms: report.durationMs,
        // Lists, not objects keyed by category: the output redactor masks values under keys like "secret".
        by_severity: countBy(report.issues, (i) => i.severity, 'severity'),
        by_category: countBy(report.issues, (i) => i.type, 'category'),
        top: bySeverity(report.issues).slice(0, 10).map(scanItem),
        ...(report.notes.length === 0 ? {} : { notes: report.notes.map((n) => untrusted(n)) }),
        next: 'Call scan_security, scan_seo or scan_assets for the full list of one area.',
      };
    },
  }),
  define({
    name: 'get_dashboard_url',
    description:
      'Use when the user wants to see issues live in the browser: starts the local dashboard if needed and returns its URL (with a one-session token). Give the URL to the user to open.',
    input: z.strictObject({}),
    skipRedact: true,
    run: async (_session, _input, ctx) => ({
      url: await ctx.dashboardUrl(),
      note: 'Local only. The token in the URL is new each start; do not share it.',
    }),
  }),
];

/** Caps a list at MAX_ITEMS and says how many were left out. */
export function cap<T>(items: readonly T[]): T[] | { items: T[]; more: string } {
  if (items.length <= MAX_ITEMS) return [...items];
  return { items: items.slice(0, MAX_ITEMS), more: `${String(items.length - MAX_ITEMS)} more` };
}

function countBy<K extends string>(
  issues: readonly Issue[],
  pick: (i: Issue) => string,
  label: K,
): ({ [P in K]: string } & { count: number })[] {
  const counts = new Map<string, number>();
  for (const i of issues) counts.set(pick(i), (counts.get(pick(i)) ?? 0) + 1);
  return [...counts].map(
    ([value, count]) => ({ [label]: value, count }) as { [P in K]: string } & { count: number },
  );
}

function bySeverity(issues: readonly Issue[]): Issue[] {
  return [...issues].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}

function scanItem(i: Issue) {
  return {
    id: i.id,
    severity: i.severity,
    category: i.type,
    title: untrusted(i.title),
    ...(i.file === null ? {} : { file: untrusted(i.file), line: i.line }),
    evidence: untrustedOrNull(i.evidence_redacted),
    fix_kind: i.fix_kind,
    fix_hint: i.fix_hint,
    prod_risk: i.prod_risk,
    ...(i.count > 1 ? { count: i.count } : {}),
  };
}

function scanResult(report: ScanReport) {
  return {
    run_id: report.run.id,
    total: report.issues.length,
    issues: cap(bySeverity(report.issues).map(scanItem)),
    ...(report.notes.length === 0 ? {} : { notes: report.notes.map((n) => untrusted(n)) }),
  };
}

function consoleItem(i: Issue) {
  return {
    id: i.id,
    kind: i.details.kind ?? null,
    severity: i.severity,
    status: i.status,
    message: untrusted(i.title),
    count: i.count,
    file: untrustedOrNull(i.file),
    line: i.line,
    column: i.details.column ?? null,
  };
}

function serverItem(i: Issue) {
  return {
    id: i.id,
    kind: i.details.kind ?? null,
    severity: i.severity,
    message: untrusted(i.title),
    count: i.count,
    file: untrustedOrNull(i.file),
    line: i.line,
  };
}

const HINTS: Record<NetworkCause, string> = {
  not_found:
    '404: route or file missing. Check the URL path, the server route and the asset location.',
  server_error: '5xx: the server threw. Call get_server_logs for the stack trace.',
  auth: '401/403: missing or rejected credentials or session.',
  client_error: '4xx: the server rejected the request. Check method, body and params.',
  cors: 'CORS: the other origin did not allow this page. Add Access-Control-Allow-Origin on that server, or proxy the call through the dev server.',
  timeout: 'Timeout: the server did not answer in time. Check for a hang or slow upstream.',
  blocked: 'Blocked by the browser (mixed content, CSP or client blocker).',
  connection_refused:
    'Connection refused: nothing listens at that host:port. Is that service running?',
  failed: 'Request failed before a response. Check the URL and that the server is up.',
};

function groupByPath(issues: readonly Issue[]) {
  const groups = new Map<string, Issue[]>();
  for (const i of issues) {
    const path = String(i.details.path ?? i.title);
    groups.set(path, [...(groups.get(path) ?? []), i]);
  }
  return [...groups].map(([path, list]) => ({
    path: untrusted(path, 500),
    hint: HINTS[(list[0]?.details.cause ?? 'failed') as NetworkCause],
    calls: list.map((i) => ({
      id: i.id,
      method: i.details.method ?? null,
      status: i.details.status ?? null,
      cause: i.details.cause ?? null,
      resource_type: i.details.resource_type ?? null,
      count: i.count,
      ...(i.details.external === true ? { external: true } : {}),
    })),
  }));
}

function suggestionOut(s: FixSuggestion) {
  return {
    cause: untrusted(s.cause),
    diff: untrustedOrNull(s.diff, 8000),
    confidence: s.confidence,
  };
}

function formatLine(l: LogLine): string {
  const time = l.at === null ? '' : `${l.at.slice(11, 23)} `;
  return `${time}[${l.stream}] ${l.text}`;
}

function withOffTarget<T extends object>(
  session: Session,
  body: T,
): T | (T & { off_target: string[] }) {
  return session.offTarget.length === 0
    ? body
    : { ...body, off_target: session.offTarget.map((u) => untrusted(u, 500)) };
}
