import type { Issue } from '@fixitbro/shared';
import type { LogLine, NetworkCause, Session } from '@fixitbro/core';
import { z } from 'zod';

export const MAX_ITEMS = 50;
const DEFAULT_WAIT_MS = 1000;
const MAX_WAIT_MS = 30_000;

export interface ToolDef<S extends z.ZodObject = z.ZodObject> {
  name: string;
  description: string;
  input: S;
  run: (session: Session, input: z.infer<S>) => Promise<unknown>;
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
        lines: session.logs.tail(input.lines).map(formatLine),
        errors: cap(errors.map(serverItem)),
      };
    },
  }),
  define({
    name: 'read_file_and_fix',
    description:
      'Use after a get_* tool returned an issue id: reads the mapped source window (with line numbers) and returns the error plus a suggested fix as a diff. Read-only; it does not edit files.',
    input: z.strictObject({ issueId }),
    run: (session, input) => {
      const { issue, window, suggestion } = session.readForFix(input.issueId);
      if (window === null) {
        return Promise.resolve({
          mapped: false,
          id: issue.id,
          error: issue.title,
          reason:
            'This issue has no source file in PROJECT_ROOT (network call, bundled or external code).',
          fix: suggestion,
        });
      }
      return Promise.resolve({
        mapped: true,
        id: issue.id,
        file: window.file,
        line: window.line,
        error: issue.title,
        code: window.code,
        fix: suggestion,
      });
    },
  }),
  define({
    name: 'check_if_fixed',
    description:
      'Use after editing code: reloads the target, re-collects console, network and new server-log errors, and reports each issue as "fixed" or "still broken", plus new issues.',
    input: z.strictObject({
      issueId: issueId.optional().describe('Check one issue; omit to check all open issues.'),
    }),
    run: async (session, input) => {
      const result = await session.checkIfFixed(input.issueId, DEFAULT_WAIT_MS);
      return {
        checked: cap(
          result.checked.map(({ issue, fixed }) => ({
            id: issue.id,
            title: issue.title,
            result: fixed ? 'fixed' : 'still broken',
          })),
        ),
        new_issues: cap(
          result.newIssues.map((i) => ({
            id: i.id,
            type: i.type,
            title: i.title,
            file: i.file,
            line: i.line,
          })),
        ),
      };
    },
  }),
  define({
    name: 'get_dashboard_url',
    description:
      'Use when the user wants to see issues in the browser dashboard: returns its local URL.',
    input: z.strictObject({}),
    run: () => Promise.resolve({ url: null, message: 'dashboard not built yet' }),
  }),
];

/** Caps a list at MAX_ITEMS and says how many were left out. */
export function cap<T>(items: readonly T[]): T[] | { items: T[]; more: string } {
  if (items.length <= MAX_ITEMS) return [...items];
  return { items: items.slice(0, MAX_ITEMS), more: `${String(items.length - MAX_ITEMS)} more` };
}

function consoleItem(i: Issue) {
  return {
    id: i.id,
    kind: i.details.kind ?? null,
    severity: i.severity,
    status: i.status,
    message: i.title,
    count: i.count,
    file: i.file,
    line: i.line,
    column: i.details.column ?? null,
  };
}

function serverItem(i: Issue) {
  return {
    id: i.id,
    kind: i.details.kind ?? null,
    severity: i.severity,
    message: i.title,
    count: i.count,
    file: i.file,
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
    path,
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

function formatLine(l: LogLine): string {
  const time = l.at === null ? '' : `${l.at.slice(11, 23)} `;
  return `${time}[${l.stream}] ${l.text}`;
}

function withOffTarget<T extends object>(
  session: Session,
  body: T,
): T | (T & { off_target: string[] }) {
  return session.offTarget.length === 0 ? body : { ...body, off_target: [...session.offTarget] };
}
