import type { Issue, IssueStatus, IssueType, Severity } from '@fixitbro/shared/wire';
import { SEVERITY_LABEL } from './format';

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
  sort: Sort;
}

/** Feed order. `severity` groups by severity (the default); the others are one flat list. */
export type Sort = 'severity' | 'newest' | 'count' | 'file';

export const SORT_LABEL: Record<Sort, string> = {
  severity: 'Severity',
  newest: 'Newest',
  count: 'Most seen',
  file: 'File',
};

export const EMPTY_FILTERS: Filters = {
  section: 'all',
  severity: 'any',
  type: 'any',
  status: 'open',
  file: '',
  text: '',
  sort: 'severity',
};

/** The filters kept between visits. The section comes from the address, so it is not stored. */
export type StoredFilters = Omit<Filters, 'section'>;

/**
 * Reads stored filters back, field by field: anything missing, unknown or of the wrong type falls
 * back to the default, so an old or hand-edited value can never break the page.
 */
export function parseStoredFilters(
  raw: unknown,
  options: { types: readonly string[]; statuses: readonly string[] },
): StoredFilters {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const pick = <T extends string>(v: unknown, allowed: readonly string[], fallback: T): T =>
    typeof v === 'string' && allowed.includes(v) ? (v as T) : fallback;
  const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 200) : '');
  return {
    severity: pick(o.severity, ['any', ...SEVERITIES], EMPTY_FILTERS.severity),
    type: pick(o.type, ['any', ...options.types], EMPTY_FILTERS.type),
    status: pick(o.status, ['open', 'any', ...options.statuses], EMPTY_FILTERS.status),
    sort: pick(o.sort, Object.keys(SORT_LABEL), EMPTY_FILTERS.sort),
    text: str(o.text),
    file: str(o.file),
  };
}

/** True when the user narrowed the list (the section is navigation and sort is order, not filters). */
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

/** Open issues per severity tab: every filter applies except severity itself. */
export function severityCounts(
  issues: readonly Issue[],
  f: Filters,
): Record<Severity | 'any', number> {
  const counts = { any: 0, critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const i of applyFilters(issues, { ...f, severity: 'any' })) {
    counts.any += 1;
    counts[i.severity] += 1;
  }
  return counts;
}

export interface FeedGroup {
  key: string;
  /** Null: one flat list, no group heading. */
  label: string | null;
  issues: Issue[];
}

const newestFirst = (a: Issue, b: Issue) => b.updated_at.localeCompare(a.updated_at);
const BY: Record<Exclude<Sort, 'severity'>, (a: Issue, b: Issue) => number> = {
  newest: newestFirst,
  count: (a, b) => b.count - a.count || newestFirst(a, b),
  file: (a, b) =>
    Number(a.file === null) - Number(b.file === null) ||
    (a.file ?? '').localeCompare(b.file ?? '') ||
    (a.line ?? 0) - (b.line ?? 0) ||
    newestFirst(a, b),
};

/** The first `limit` issues across the groups, in order; groups left empty are dropped. */
export function limitGroups(groups: readonly FeedGroup[], limit: number): FeedGroup[] {
  let left = limit;
  return groups
    .map((g) => {
      const issues = g.issues.slice(0, Math.max(0, left));
      left -= issues.length;
      return { ...g, issues };
    })
    .filter((g) => g.issues.length > 0);
}

/**
 * Severity: critical first, newest first inside a group, empty groups dropped. Any other sort:
 * one flat list in that order (issues without a file sort last by file).
 */
export function groupIssues(issues: readonly Issue[], sort: Sort): FeedGroup[] {
  if (sort !== 'severity') return [{ key: sort, label: null, issues: [...issues].sort(BY[sort]) }];
  const newest = [...issues].sort(newestFirst);
  return SEVERITIES.map((severity) => ({
    key: severity,
    label: SEVERITY_LABEL[severity],
    issues: newest.filter((i) => i.severity === severity),
  })).filter((g) => g.issues.length > 0);
}
