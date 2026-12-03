import type { Issue, IssueStatus, IssueType, Severity } from '@fixitbro/shared/wire';

export type Section = 'all' | 'console' | 'network' | 'server' | 'security' | 'seo' | 'assets';

export const SECTION_TYPES: Record<Exclude<Section, 'all'>, readonly IssueType[]> = {
  console: ['console'],
  network: ['network'],
  server: ['server_log'],
  security: ['secret', 'exposure', 'header', 'dev_prod', 'dependency'],
  seo: ['seo'],
  assets: ['asset'],
};

export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

export interface Filters {
  section: Section;
  severity: Severity | 'any';
  type: IssueType | 'any';
  status: IssueStatus | 'open' | 'any';
  file: string;
  text: string;
}

export const EMPTY_FILTERS: Filters = {
  section: 'all',
  severity: 'any',
  type: 'any',
  status: 'open',
  file: '',
  text: '',
};

/** True when the user narrowed the list (the section is navigation, not a filter). */
export function hasFilters(f: Filters): boolean {
  return (
    f.severity !== 'any' ||
    f.type !== 'any' ||
    f.status !== 'open' ||
    f.file.trim() !== '' ||
    f.text.trim() !== ''
  );
}

function statusMatches(issue: Issue, status: Filters['status']): boolean {
  if (status === 'any') return true;
  if (status === 'open') return issue.status !== 'ignored';
  return issue.status === status;
}

export function applyFilters(issues: readonly Issue[], f: Filters): Issue[] {
  const text = f.text.trim().toLowerCase();
  const file = f.file.trim().toLowerCase();
  const types = f.section === 'all' ? null : SECTION_TYPES[f.section];
  return issues.filter(
    (i) =>
      (types === null || types.includes(i.type)) &&
      (f.severity === 'any' || i.severity === f.severity) &&
      (f.type === 'any' || i.type === f.type) &&
      statusMatches(i, f.status) &&
      (file === '' || (i.file ?? '').toLowerCase().includes(file)) &&
      (text === '' ||
        i.title.toLowerCase().includes(text) ||
        i.fix_hint.toLowerCase().includes(text)),
  );
}

export interface SeverityGroup {
  severity: Severity;
  issues: Issue[];
}

/** Critical first; newest first inside a group. Empty groups are dropped. */
export function groupBySeverity(issues: readonly Issue[]): SeverityGroup[] {
  const newest = [...issues].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return SEVERITIES.map((severity) => ({
    severity,
    issues: newest.filter((i) => i.severity === severity),
  })).filter((g) => g.issues.length > 0);
}
