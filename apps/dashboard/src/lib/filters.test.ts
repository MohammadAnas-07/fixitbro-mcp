import type { Issue } from '@fixitbro/shared/wire';
import { describe, expect, it } from 'vitest';
import { applyFilters, EMPTY_FILTERS, groupBySeverity, hasFilters } from './filters';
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
  });

  it('groups by severity, critical first, newest first inside a group', () => {
    const a = makeIssue({ severity: 'high', updated_at: '2026-01-01T00:00:00.000Z' });
    const b = makeIssue({ severity: 'high', updated_at: '2026-01-02T00:00:00.000Z' });
    const c = makeIssue({ severity: 'critical' });
    const groups = groupBySeverity([a, b, c]);
    expect(groups.map((g) => g.severity)).toEqual(['critical', 'high']);
    expect(groups[1]?.issues.map((i) => i.id)).toEqual([b.id, a.id]);
  });
});
