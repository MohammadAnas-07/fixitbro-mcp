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

const RISK_TYPES = new Set(['secret', 'exposure', 'asset', 'seo', 'dev_prod']);
const CLOSED = new Set(['verified', 'ignored']);

/** What would hurt in production (medium and above): leaks, broken assets, missing meta, indexing blockers. Most severe first. */
export function productionRisks(issues: readonly Issue[]): Issue[] {
  return issues
    .filter(
      (i) =>
        !CLOSED.has(i.status) &&
        RISK_TYPES.has(i.type) &&
        SEVERITIES.indexOf(i.severity) <= SEVERITIES.indexOf('medium'),
    )
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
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
