import type { LiveState } from '../state/live';
import { countIssues } from './counts';
import { SEVERITIES } from './filters';
import { redact, type DashboardState, type Issue, type Severity } from '@fixitbro/shared/wire';

const WEIGHT: Record<Severity, number> = { critical: 25, high: 10, medium: 5, low: 2, info: 0 };

/** 100 = nothing open. Each open issue costs points by severity. */
export function healthScore(counts: DashboardState['counts']): number {
  let cost = 0;
  for (const [severity, n] of Object.entries(counts.by_severity)) {
    cost += WEIGHT[severity as Severity] * n;
  }
  return Math.max(0, 100 - cost);
}

/** Health score of the issues that say something about production (not dev-server header gaps). */
export function scoreIssues(issues: readonly Issue[]): number {
  return healthScore(countIssues(issues.filter((i) => i.details.dev_server !== true)));
}

/**
 * Whether the numbers can be trusted: `none` before any scan finished, `offline` when the target
 * is unreachable, `done` after a completed scan. Runs are newest first.
 */
export function scanStatus(state: Pick<LiveState, 'runs' | 'live'>): 'none' | 'offline' | 'done' {
  const last = state.runs.find((r) => r.status === 'done' || r.status === 'failed');
  if (last === undefined) return 'none';
  return last.status === 'failed' || state.live.offline ? 'offline' : 'done';
}

/** The score in plain words. Never "Healthy" without a finished scan behind it. */
export function healthLabel(
  status: ReturnType<typeof scanStatus>,
  score: number,
): { grade: string; note: string } {
  if (status === 'none') return { grade: 'No data', note: 'Run a scan to get a score.' };
  if (status === 'offline')
    return { grade: 'No data', note: 'The last scan could not reach your app.' };
  if (score >= 90) return { grade: 'Healthy', note: 'Nothing urgent. Keep an eye on new issues.' };
  if (score >= 60)
    return { grade: 'Needs attention', note: 'A few problems are worth fixing before you ship.' };
  return { grade: 'At risk', note: 'Serious problems found. Start with the list below.' };
}

const CLOSED = new Set(['verified', 'ignored']);

/**
 * "Fix these first": open issues by impact, from any category. Impact is severity first, then how
 * often it was seen, then whether FixItBro can fix it itself (a quick win). Info notices are left out.
 */
export function fixFirst(issues: readonly Issue[], limit = 5): Issue[] {
  const rank = (i: Issue) => SEVERITIES.indexOf(i.severity);
  return issues
    .filter((i) => !CLOSED.has(i.status) && i.severity !== 'info')
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        b.count - a.count ||
        Number(b.fix_kind === 'autofix') - Number(a.fix_kind === 'autofix'),
    )
    .slice(0, limit);
}

/** Compact prompt for an AI tool. Redacted again in case anything slipped through. */
export function copyForAi(issue: Issue): string {
  const where = issue.file === null ? 'no source file' : `${issue.file}:${String(issue.line ?? 1)}`;
  const lines = [
    `Fix this ${issue.severity} ${issue.type} issue found by FixItBro (id ${issue.id}).`,
    `Problem: ${issue.title}`,
    `Where: ${where}`,
    `Why it matters: ${issue.prod_risk}`,
    `Hint: ${issue.fix_hint}`,
  ];
  if (issue.evidence_redacted !== '') lines.push(`Evidence:\n${issue.evidence_redacted}`);
  if (issue.suggestion?.diff != null) lines.push(`Suggested diff:\n${issue.suggestion.diff}`);
  lines.push('Then call check_if_fixed with the issue id.');
  return redact(lines.join('\n'));
}

/**
 * The MCP call to paste into the AI tool: preview_fix for autofix issues (diff, then apply_fix),
 * read_file_and_fix for the rest (code context for an AI patch).
 */
export function fixCommand(issue: Pick<Issue, 'id' | 'fix_kind'>): string {
  const tool = issue.fix_kind === 'autofix' ? 'preview_fix' : 'read_file_and_fix';
  return `${tool} ${JSON.stringify({ issueId: issue.id })}`;
}
