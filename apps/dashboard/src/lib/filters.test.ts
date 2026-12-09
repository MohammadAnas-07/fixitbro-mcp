import type { Issue } from '@fixitbro/shared/wire';
import { describe, expect, it } from 'vitest';
import {
  applyFilters,
  EMPTY_FILTERS,
  groupIssues,
  hasFilters,
  limitGroups,
  parseStoredFilters,
  severityCounts,
} from './filters';
import { makeIssue } from './testing';

describe('filters', () => {
  const issues: Issue[] = [
    makeIssue({ severity: 'low', type: 'seo', title: 'Missing meta description', file: null }),
    makeIssue({
      severity: 'critical',
      type: 'secret',
      title: 'Stripe key in bundle',
      file: 'src/pay.ts',
    }),
    makeIssue({
      severity: 'high',
      type: 'console',
      title: 'TypeError',
      status: 'ignored',
      file: 'app.js',
    }),
  ];

  it('hides ignored issues unless the status filter asks for them', () => {
    expect(applyFilters(issues, EMPTY_FILTERS)).toHaveLength(2);
    expect(applyFilters(issues, { ...EMPTY_FILTERS, status: 'ignored' })).toHaveLength(1);
  });

  it('filters by severity, section, file and case-insensitive text', () => {
    expect(applyFilters(issues, { ...EMPTY_FILTERS, severity: 'critical' })[0]?.title).toBe(
      'Stripe key in bundle',
    );
    expect(applyFilters(issues, { ...EMPTY_FILTERS, section: 'security' })).toHaveLength(1);
    expect(applyFilters(issues, { ...EMPTY_FILTERS, file: 'pay' })).toHaveLength(1);
    expect(applyFilters(issues, { ...EMPTY_FILTERS, text: 'META' })).toHaveLength(1);
    expect(hasFilters({ ...EMPTY_FILTERS, section: 'seo' })).toBe(false);
    expect(hasFilters({ ...EMPTY_FILTERS, text: 'x' })).toBe(true);
    expect(hasFilters({ ...EMPTY_FILTERS, sort: 'newest' })).toBe(false);
  });

  it('counts severity tabs with every filter except severity', () => {
    const counts = severityCounts(issues, { ...EMPTY_FILTERS, severity: 'low' });
    expect(counts).toMatchObject({ any: 2, critical: 1, low: 1, high: 0 });
    expect(severityCounts(issues, { ...EMPTY_FILTERS, text: 'stripe' }).any).toBe(1);
  });

  it('groups by severity, critical first, newest first inside a group', () => {
    const a = makeIssue({ severity: 'high', updated_at: '2026-01-01T00:00:00.000Z' });
    const b = makeIssue({ severity: 'high', updated_at: '2026-01-02T00:00:00.000Z' });
    const c = makeIssue({ severity: 'critical' });
    const groups = groupIssues([a, b, c], 'severity');
    expect(groups.map((g) => g.label)).toEqual(['Critical', 'High']);
    expect(groups[1]?.issues.map((i) => i.id)).toEqual([b.id, a.id]);
  });

  it('other sorts give one flat list: newest, most seen, file with no-file last', () => {
    const a = makeIssue({
      count: 1,
      file: 'b.js',
      line: 2,
      updated_at: '2026-01-03T00:00:00.000Z',
    });
    const b = makeIssue({ count: 9, file: null, updated_at: '2026-01-02T00:00:00.000Z' });
    const c = makeIssue({
      count: 3,
      file: 'b.js',
      line: 1,
      updated_at: '2026-01-01T00:00:00.000Z',
    });
    const ids = (sort: 'newest' | 'count' | 'file') =>
      groupIssues([a, b, c], sort).flatMap((g) => g.issues.map((i) => i.id));
    expect(groupIssues([a], 'newest')[0]?.label).toBeNull();
    expect(ids('newest')).toEqual([a.id, b.id, c.id]);
    expect(ids('count')).toEqual([b.id, c.id, a.id]);
    expect(ids('file')).toEqual([c.id, a.id, b.id]);
  });
});

describe('parseStoredFilters', () => {
  const options = { types: ['console', 'seo'], statuses: ['found', 'ignored'] };
  const { severity, type, status, sort, text, file } = EMPTY_FILTERS;
  const defaults = { severity, type, status, sort, text, file };

  it('keeps valid stored values', () => {
    const stored = {
      severity: 'high',
      type: 'seo',
      status: 'ignored',
      sort: 'newest',
      text: 'meta',
      file: 'src',
    };
    expect(parseStoredFilters(stored, options)).toEqual(stored);
  });

  it('falls back to defaults for missing, unknown or wrong-typed fields', () => {
    expect(parseStoredFilters(null, options)).toEqual(defaults);
    expect(parseStoredFilters('x', options)).toEqual(defaults);
    expect(
      parseStoredFilters(
        { severity: 'huge', type: 'nope', status: 1, sort: 'random', text: 5, section: 'seo' },
        options,
      ),
    ).toEqual(defaults);
  });
});

describe('limitGroups', () => {
  it('keeps the first n issues across groups in order and drops emptied groups', () => {
    const a = makeIssue();
    const b = makeIssue();
    const c = makeIssue();
    const groups = [
      { key: 'high', label: 'High', issues: [a, b] },
      { key: 'low', label: 'Low', issues: [c] },
    ];
    expect(limitGroups(groups, 3)).toEqual(groups);
    expect(limitGroups(groups, 1)).toEqual([{ key: 'high', label: 'High', issues: [a] }]);
  });
});
