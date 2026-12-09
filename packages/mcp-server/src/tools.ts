import { PromptKindSchema, type Issue } from '@fixitbro/shared';
import {
  fixHistory,
  type FixSuggestion,
  type LogLine,
  type NetworkCause,
  type ScanGroup,
  type ScanReport,
  type Session,
} from '@fixitbro/core';
import { z } from 'zod';
import {
  bySeverity,
  clampLimit,
  compactDiff,
  dedupe,
  healthScore,
  issueRow,
  LIST_ROWS,
  line,
  moreHint,
  ROW_HEADER,
  severityCounts,
  SUMMARY_ROWS,
  UNTRUSTED_LINE,
  where,
} from './compact.js';
import { buildFixPrompt, topPromptKind } from './fixPrompt.js';
import { untrusted, untrustedOrNull } from './untrusted.js';

export const MAX_ITEMS = 50;
const DEFAULT_WAIT_MS = 1000;
const MAX_WAIT_MS = 30_000;
const DASHBOARD_REOPEN_MS = 60_000;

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
  /** Opens a URL in the browser. Returns false when opening is off (--no-open, CI, headless) or failed. */
  openUrl: (url: string) => boolean;
  /** Per MCP session. */
  state: { confirmedApply: boolean; dashboardOpenedAt: number };
}

const collectInput = z.strictObject({
  reload: z.boolean().default(false).describe('Reload first.'),
  waitMs: z
    .number()
    .int()
    .min(0)
    .max(MAX_WAIT_MS)
    .default(DEFAULT_WAIT_MS)
    .describe('Extra wait, ms.'),
  limit: z.number().int().min(1).max(MAX_ITEMS).optional(),
});
const issueId = z.uuid();

const define = <S extends z.ZodObject>(tool: ToolDef<S>): ToolDef => tool;

const scanInput = z.strictObject({
  detail: z.enum(['summary', 'full']).default('summary'),
  limit: z.number().int().min(1).max(MAX_ITEMS).optional(),
  offset: z.number().int().min(0).optional(),
});
const fullScanInput = scanInput.extend({
  confirm: z.boolean().default(false).describe('Allow npm audit (needs ALLOW_NETWORK_AUDIT).'),
});

const scanTool = (name: string, description: string, group: ScanGroup) =>
  define({
    name,
    description,
    input: scanInput,
    run: async (session, input) =>
      scanText(await session.scan(group, { confirm: false }), input, false),
  });

export const TOOLS: ToolDef[] = [
  define({
    name: 'get_console_errors',
    description:
      'Use first for a blank page or JS error. Returns distinct console errors with file:line.',
    input: collectInput,
    run: async (session, input) => {
      const issues = (await session.collectBrowser(input)).filter((i) => i.type === 'console');
      return listText(
        session,
        issues,
        input.limit,
        'id | kind | count | message | file:line',
        (i) =>
          [
            i.id,
            String(i.details.kind ?? '-'),
            `x${String(i.count)}`,
            line(i.title),
            where(i),
          ].join(' | '),
      );
    },
  }),
  define({
    name: 'get_network_errors',
    description: 'Use when a request fails. Returns failed requests with a likely cause.',
    input: collectInput,
    run: async (session, input) => {
      const issues = (await session.collectBrowser(input)).filter((i) => i.type === 'network');
      const causes = new Set(issues.map((i) => causeOf(i)));
      const text = listText(
        session,
        issues,
        input.limit,
        'id | method path | status/cause | count',
        (i) =>
          [
            i.id,
            `${String(i.details.method ?? '-')} ${line(String(i.details.path ?? i.title), 160)}`,
            String(i.details.status ?? causeOf(i)),
            `x${String(i.count)}`,
          ].join(' | '),
        (i) => `${String(i.details.method)}|${String(i.details.path ?? i.title)}|${causeOf(i)}`,
      );
      const hints = [...causes].map((c) => `${c}: ${HINTS[c]}`);
      return hints.length === 0 ? text : `${text}\n${hints.join('\n')}`;
    },
  }),
  define({
    name: 'get_server_logs',
    description:
      'Use for a 500 or a crashed dev server. Returns server errors and recent log lines.',
    input: z.strictObject({
      lines: z.number().int().min(1).max(100).default(50),
      limit: z.number().int().min(1).max(100).optional(),
    }),
    run: async (session, input) => {
      const errors = await session.collectServer();
      const limit = Math.min(input.limit ?? LIST_ROWS, 100);
      const rows = dedupe(
        session.logs.tail(input.lines),
        (l) => `${l.stream}|${l.text}`,
        () => 1,
      );
      const shown = rows.slice(-limit);
      const parts = [
        UNTRUSTED_LINE,
        `source: ${session.logs.source}`,
        errors.length === 0
          ? 'errors: none'
          : `errors: ${String(errors.length)} (id | kind | count | message | file:line)`,
        ...[...errors]
          .sort(newest)
          .slice(0, limit)
          .map((i) =>
            [
              i.id,
              String(i.details.kind ?? '-'),
              `x${String(i.count)}`,
              line(i.title),
              where(i),
            ].join(' | '),
          ),
        moreHint(errors.length, Math.min(errors.length, limit)),
        `lines: ${String(shown.length)} of ${String(rows.length)} distinct`,
        ...shown.map(
          ({ item, count }) => `${count > 1 ? `x${String(count)} ` : ''}${logText(item)}`,
        ),
        moreHint(rows.length, shown.length),
      ];
      return parts.filter((p) => p !== '').join('\n');
    },
  }),
  define({
    name: 'read_file_and_fix',
    description: 'Reads the source window and a suggested diff for an issue id. Read-only.',
    input: z.strictObject({ issueId }),
    run: async (session, input) => {
      const { issue, window, suggestion } = await session.readForFix(input.issueId);
      if (window === null) {
        return {
          mapped: false,
          id: issue.id,
          error: untrusted(issue.title),
          reason: 'No source file in PROJECT_ROOT (network call, bundled or external code).',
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
    name: 'get_finding',
    description: 'Full detail of one finding by id.',
    input: z.strictObject({ id: issueId }),
    run: (session, input) => {
      const issue = session.getIssue(input.id);
      return Promise.resolve(findingText(issue, fixHistory(issue, session.store.listFixes())));
    },
  }),
  define({
    name: 'get_fix_prompt',
    description:
      'Builds one ready-to-paste fix prompt from real findings. Only on request. kind: seo, ui_ux, security, performance, errors, system_design (plan only), top_issues (fix up to 5).',
    input: z.strictObject({
      kind: PromptKindSchema,
      findingIds: z.array(issueId).min(1).max(50).optional(),
      scope: z.string().min(1).max(200).optional(),
      detail: z.enum(['summary', 'full']).default('summary'),
    }),
    run: (session, input) => Promise.resolve(buildFixPrompt(session, input)),
  }),
  define({
    name: 'check_if_fixed',
    description: 'Use after editing code. Re-checks issues: fixed or still broken, plus new ones.',
    input: z.strictObject({
      issueId: issueId.optional(),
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
    'Security check: secrets, exposed files, headers, cookies, CORS. Values redacted.',
    'security',
  ),
  scanTool(
    'scan_seo',
    'SEO check: title, meta, headings, Open Graph, robots, sitemap, links.',
    'seo',
  ),
  scanTool(
    'scan_assets',
    'Asset check: broken or oversized images, alt text, fonts, CSS, JS.',
    'assets',
  ),
  define({
    name: 'scan_dependencies',
    description:
      'Checks lockfile and version ranges. The audit needs ALLOW_NETWORK_AUDIT and confirm.',
    input: fullScanInput,
    run: async (session, input) =>
      scanText(await session.scan('dependencies', { confirm: input.confirm }), input, false),
  }),
  define({
    name: 'run_full_scan',
    description:
      'Full health check: security, SEO and assets. Returns score, counts, top findings.',
    input: fullScanInput,
    run: async (session, input) =>
      scanText(await session.scan('full', { confirm: input.confirm }), input, true),
  }),
  define({
    name: 'get_dashboard_url',
    description: 'Opens the live dashboard and returns its URL.',
    input: z.strictObject({}),
    skipRedact: true,
    run: async (_session, _input, ctx) => {
      const url = await ctx.dashboardUrl();
      const recent = Date.now() - ctx.state.dashboardOpenedAt < DASHBOARD_REOPEN_MS;
      const opened = recent || ctx.openUrl(url);
      if (opened && !recent) ctx.state.dashboardOpenedAt = Date.now();
      return `${url} ${opened ? 'Dashboard open. Details are there.' : 'Open this link. Details are there.'}`;
    },
  }),
];

/** Caps a list at MAX_ITEMS and says how many were left out. */
function cap<T>(items: readonly T[]): T[] | { items: T[]; more: string } {
  if (items.length <= MAX_ITEMS) return [...items];
  return { items: items.slice(0, MAX_ITEMS), more: `${String(items.length - MAX_ITEMS)} more` };
}

function newest(a: Issue, b: Issue): number {
  return b.updated_at.localeCompare(a.updated_at);
}

function causeOf(i: Issue): NetworkCause {
  return (i.details.cause ?? 'failed') as NetworkCause;
}

/** Deduped, newest-first list of browser issues, capped, with the off-target note. */
function listText(
  session: Session,
  issues: readonly Issue[],
  limit: number | undefined,
  header: string,
  row: (i: Issue) => string,
  key: (i: Issue) => string = (i) => `${i.title}|${where(i)}`,
): string {
  const rows = dedupe([...issues].sort(newest), key, (i) => i.count);
  const max = limit ?? LIST_ROWS;
  const shown = rows.slice(0, max);
  const parts = [
    UNTRUSTED_LINE,
    rows.length === 0
      ? 'none found'
      : `${String(rows.length)} distinct, ${String(issues.length)} total. ${header}`,
    ...shown.map(({ item, count }) => row({ ...item, count })),
    moreHint(rows.length, shown.length),
    session.offTarget.length === 0
      ? ''
      : `off-target: ${session.offTarget
          .slice(0, 3)
          .map((u) => line(u, 120))
          .join(' ')}`,
  ];
  return parts.filter((p) => p !== '').join('\n');
}

function logText(l: LogLine): string {
  return line(`[${l.stream}] ${l.text}`);
}

/**
 * Scan result as short text. Summary: score, counts and the top rows. Full: every row in the page
 * with evidence, hint and risk. One finding in full detail: get_finding.
 */
function scanText(
  report: ScanReport,
  input: { detail: 'summary' | 'full'; limit?: number | undefined; offset?: number | undefined },
  withRun: boolean,
): string {
  const full = input.detail === 'full';
  const limit = clampLimit(input.limit, full ? MAX_ITEMS : SUMMARY_ROWS);
  const offset = input.offset ?? 0;
  const issues = bySeverity(report.issues);
  const page = issues.slice(offset, offset + limit);
  const fixable = issues.filter((i) => i.fix_kind === 'autofix').length;
  const head = `run ${report.run.id.slice(0, 8)} | score ${String(healthScore(issues))}/100 | ${String(issues.length)} issues: ${severityCounts(issues)}`;
  const rows = page.flatMap((i) =>
    full
      ? [
          issueRow(i),
          `  type: ${i.type} | fix: ${i.fix_kind} | count: ${String(i.count)}`,
          `  evidence: ${line(i.evidence_redacted || '-', 2000)}`,
          `  hint: ${line(i.fix_hint, 500)}`,
          `  risk: ${line(i.prod_risk, 500)}`,
        ]
      : [issueRow(i)],
  );
  const more = moreHint(issues.length, page.length, offset);
  const notes = report.notes.slice(0, 3).map((n) => `note: ${line(n, 160)}`);
  return [
    UNTRUSTED_LINE,
    head,
    ...(page.length === 0 ? ['No issues found.'] : [ROW_HEADER, ...rows]),
    more === '' ? '' : `${more} Use get_finding({id}) for one finding.`,
    ...notes,
    ...sayLines(issues, fixable, withRun),
    promptHint(issues),
  ]
    .filter((p) => p !== '')
    .join('\n');
}

/** The words for the user, built only from numbers FixItBro computed (never from app text). */
function sayLines(issues: readonly Issue[], fixable: number, dashboard: boolean): string[] {
  const score = `Health score ${String(healthScore(issues))}/100`;
  if (issues.length === 0) return [`Say: ${score}. No issues found.`];
  const n = issues.length;
  return [
    `Say: ${score}, ${String(n)} issue${n === 1 ? '' : 's'} (${severityCounts(issues)}).`,
    fixable > 0
      ? `Say: ${String(fixable)} can be fixed automatically. Want me to run fix_all?`
      : 'Say: None can be fixed automatically.',
    ...(dashboard ? ['Say: Full details are in the dashboard.'] : []),
  ];
}

/** One short line offering get_fix_prompt, only when something can be fixed (autofix or assisted). */
function promptHint(issues: readonly Issue[]): string {
  const actionable = issues.filter((i) => i.fix_kind !== 'manual');
  return actionable.length === 0
    ? ''
    : `Need a ready prompt? get_fix_prompt kind=${topPromptKind(actionable)}`;
}

function findingText(i: Issue, history: readonly string[]): string {
  const diff = i.suggestion?.diff;
  return [
    UNTRUSTED_LINE,
    `${i.id} | ${i.severity} | ${i.type} | ${i.status} | x${String(i.count)}`,
    `title: ${line(i.title, 500)}`,
    `where: ${where(i)}`,
    `fix: ${i.fix_kind}. ${line(i.fix_hint, 300)}`,
    `risk: ${line(i.prod_risk, 300)}`,
    `evidence: ${line(i.evidence_redacted || '-', 1000)}`,
    ...(i.suggestion === undefined
      ? []
      : [`cause: ${line(i.suggestion.cause, 300)}`, ...(diff ? [compactDiff(diff)] : [])]),
    ...history.map((h) => line(h, 200)),
  ].join('\n');
}

const HINTS: Record<NetworkCause, string> = {
  not_found: '404, route or file missing. Check URL path, server route, asset location.',
  server_error: '5xx, the server threw. Call get_server_logs.',
  auth: '401/403, credentials or session missing.',
  client_error: '4xx, request rejected. Check method, body, params.',
  cors: 'CORS. Allow the origin on that server or proxy through the dev server.',
  timeout: 'Timeout. Check for a hang or slow upstream.',
  blocked: 'Blocked by the browser (mixed content, CSP, blocker).',
  connection_refused: 'Nothing listens at that host:port.',
  failed: 'Failed before a response. Check the URL and the server.',
};

function suggestionOut(s: FixSuggestion) {
  return {
    cause: untrusted(s.cause),
    diff: s.diff === null ? null : untrusted(compactDiff(s.diff)),
    confidence: s.confidence,
  };
}
