import { redact, type Fix, type Issue } from '@fixitbro/shared';

const MAX_TRIED = 2;
const MAX_LINE = 199;
const OPEN: ReadonlySet<Issue['status']> = new Set(['found', 'failed']);

/**
 * Short history lines for one finding, from the stored fixes (issue ids are stable per
 * fingerprint): a regression line when a verified fix did not hold, and up to two lines for fixes
 * that were rolled back. Summaries and reasons only, never diffs; secrets are redacted.
 */
export function fixHistory(issue: Issue, fixes: readonly Fix[]): string[] {
  const own = fixes
    .filter((f) => f.issue_id === issue.id)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const lines: string[] = [];
  const held = own.find((f) => f.status === 'verified');
  if (held !== undefined && OPEN.has(issue.status)) {
    lines.push(`Regression: fixed by ${held.id} on ${held.updated_at.slice(0, 10)}, came back.`);
  }
  for (const f of own.filter((x) => x.status === 'rolled_back').slice(0, MAX_TRIED)) {
    lines.push(
      `Tried before: ${short(f.summary, 80)}, rolled back because ${short(f.reason ?? 'no reason saved', 70)}.`,
    );
  }
  return lines.map((l) => (l.length <= MAX_LINE ? l : `${l.slice(0, MAX_LINE - 1)}…`));
}

function short(text: string, max: number): string {
  const one = redact(text)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '');
  return one.length <= max ? one : `${one.slice(0, max - 1)}…`;
}
