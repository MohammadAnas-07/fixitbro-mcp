import { detectStack, fillPrompt, fixHistory, SEVERITY_RANK, type Session } from '@fixitbro/core';
import {
  PROMPT_KIND_TYPES,
  promptKindOf,
  redact,
  type Issue,
  type PromptKind,
} from '@fixitbro/shared';
import { bySeverity, line, UNTRUSTED_LINE, where } from './compact.js';

/** The parts of a Session a prompt is built from. */
export interface PromptSource {
  readonly projectRoot: string;
  getIssue(id: string): Issue;
  readonly store: Pick<Session['store'], 'listIssues' | 'listFixes'>;
}

export interface FixPromptInput {
  kind: PromptKind;
  findingIds?: readonly string[] | undefined;
  /** Only findings whose file or title (which carries the route) contains this text. */
  scope?: string | undefined;
  detail?: 'summary' | 'full' | undefined;
}

/** About 900 tokens by default (about 4 chars per token); "full" allows more. */
export const PROMPT_CHARS = { summary: 3600, full: 12_000 } as const;
const MAX_ROWS = { summary: 8, full: 25 } as const;
const OPEN: ReadonlySet<Issue['status']> = new Set(['found', 'failed', 'fixing', 'fixed']);
const NO_VALUE_TYPES: ReadonlySet<Issue['type']> = new Set(['secret']);

const RULES =
  'Rules: when you change code, use FixItBro preview_fix then apply_fix for items marked autofix; edit files by hand only for items marked assisted or manual. Make small changes. Do not run git commands and do not push. Never print a secret value. Run the tests. Report in 5 lines.';

/**
 * One ready-to-paste prompt built from stored findings: real ids, severity, fix kind, file:line,
 * short redacted evidence and fix history. Secrets show only where they are, never the value.
 * With no matching findings, the same template becomes a generic audit prompt.
 */
export function buildFixPrompt(session: PromptSource, input: FixPromptInput): string {
  return fixPrompt(session, input).text;
}

/** The prompt text and how many findings it lists (the dashboard shows the count). */
export function fixPrompt(
  session: PromptSource,
  input: FixPromptInput,
): { text: string; findings: number } {
  const detail = input.detail ?? 'summary';
  const findings = pick(session, input);
  const fixes = session.store.listFixes();
  const rows = findings.map((i) => findingRows(i, fixHistory(i, fixes)));
  const stack = detectStack(session.projectRoot);
  const build = (shown: number) =>
    redact(
      fillPrompt(input.kind, {
        stack,
        rules: RULES,
        findings: findingsBlock(rows.slice(0, shown), findings.length, input.kind),
      }),
    );
  let shown = Math.min(rows.length, MAX_ROWS[detail]);
  let text = build(shown);
  while (text.length > PROMPT_CHARS[detail] && shown > 1) text = build(--shown);
  return { text, findings: shown };
}

/** The kind of the most severe open finding (ties: the bigger category), or system_design. */
export function topPromptKind(issues: readonly Issue[]): PromptKind {
  const open = issues.filter((i) => OPEN.has(i.status) && i.fix_kind !== 'manual');
  const counts = new Map<PromptKind, number>();
  for (const i of open)
    counts.set(promptKindOf(i.type), (counts.get(promptKindOf(i.type)) ?? 0) + 1);
  const best = [...open].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      (counts.get(promptKindOf(b.type)) ?? 0) - (counts.get(promptKindOf(a.type)) ?? 0),
  )[0];
  return best === undefined ? 'system_design' : promptKindOf(best.type);
}

/** top_issues fixes the "Fix these first" list: at most this many findings. */
const TOP_ISSUES_MAX = 5;

function pick(session: PromptSource, input: FixPromptInput): Issue[] {
  const found = pickAll(session, input);
  return input.kind === 'top_issues' ? found.slice(0, TOP_ISSUES_MAX) : found;
}

function pickAll(session: PromptSource, input: FixPromptInput): Issue[] {
  if (input.findingIds !== undefined && input.findingIds.length > 0) {
    return bySeverity([...new Set(input.findingIds)].map((id) => session.getIssue(id)));
  }
  const types = PROMPT_KIND_TYPES[input.kind];
  const scope = input.scope?.toLowerCase();
  return bySeverity(
    session.store
      .listIssues()
      .filter((i) => OPEN.has(i.status) && types.includes(i.type))
      .filter(
        (i) => scope === undefined || `${i.file ?? ''} ${i.title}`.toLowerCase().includes(scope),
      ),
  );
}

function findingRows(i: Issue, history: readonly string[]): string {
  const evidence = NO_VALUE_TYPES.has(i.type)
    ? ''
    : ` | evidence: ${safe(i.evidence_redacted, 120)}`;
  return [
    `- ${i.id} | ${i.severity} | ${i.fix_kind} | ${safe(where(i), 120)} | ${safe(i.title, 100)}${evidence}`,
    ...history.map((h) => `  ${safe(h, 200)}`),
  ].join('\n');
}

function findingsBlock(rows: readonly string[], total: number, kind: PromptKind): string {
  if (total === 0) {
    if (kind === 'top_issues') return 'none open. Run run_full_scan first.';
    return `none found by FixItBro yet for ${kind.replace('_', '/')}. Audit the project for the items below instead.`;
  }
  const more =
    total > rows.length
      ? [`(${String(total - rows.length)} more: call get_finding or list them with the scan tools)`]
      : [];
  return ['', UNTRUSTED_LINE, ...rows, ...more, '[end of data]'].join('\n');
}

/** One line, redacted, no placeholder braces or code fences from app text. */
function safe(text: string, max: number): string {
  return line(redact(text), max)
    .replace(/\{\{|\}\}/g, '{ ')
    .replace(/`{3,}/g, "'''");
}
