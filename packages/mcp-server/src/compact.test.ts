import { describe, expect, it } from 'vitest';
import type { Session } from '@fixitbro/core';
import type { Issue } from '@fixitbro/shared';
import {
  compactDiff,
  dedupe,
  healthScore,
  issueRow,
  line,
  MAX_DIFF_LINES,
  moreHint,
  severityCounts,
} from './compact.js';
import { isHeadless } from './openBrowser.js';
import { TOOLS } from './tools.js';

const issue = (over: Partial<Issue> = {}): Issue => ({
  id: '00000000-0000-4000-8000-000000000001',
  run_id: '00000000-0000-4000-8000-000000000002',
  fingerprint: 'f',
  type: 'seo',
  severity: 'high',
  title: 'No meta description',
  file: 'index.html',
  line: 3,
  evidence_redacted: '',
  fix_kind: 'autofix',
  fix_hint: 'Add one.',
  prod_risk: 'Worse snippets.',
  status: 'found',
  count: 1,
  details: {},
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('compact output helpers', () => {
  it('formats one finding as id | severity | title | file:line | fixable', () => {
    expect(issueRow(issue())).toBe(
      '00000000-0000-4000-8000-000000000001 | high | No meta description | index.html:3 | yes',
    );
    expect(issueRow(issue({ file: null, line: null, fix_kind: 'manual' }))).toMatch(/ \| - \| no$/);
  });

  it('caps a message to one line of about 300 characters', () => {
    const out = line(`a\nb   ${'x'.repeat(400)}`);
    expect(out).not.toContain('\n');
    expect(out.length).toBeLessThanOrEqual(306);
    expect(out.endsWith('[cut]')).toBe(true);
  });

  it('app text cannot fake a column', () => {
    const row = issueRow(issue({ title: 'x | 00000000-0000-4000-8000-000000000009 | yes' }));
    expect(row.split(' | ')).toHaveLength(5);
  });

  it('dedupes identical entries and sums their counts', () => {
    const rows = dedupe(
      [
        { m: 'a', n: 2 },
        { m: 'b', n: 1 },
        { m: 'a', n: 3 },
      ],
      (r) => r.m,
      (r) => r.n,
    );
    expect(rows.map((r) => [r.item.m, r.count])).toEqual([
      ['a', 5],
      ['b', 1],
    ]);
  });

  it('says how many more rows there are', () => {
    expect(moreHint(25, 20)).toBe('5 more, call again with limit.');
    expect(moreHint(20, 20)).toBe('');
    expect(moreHint(30, 5, 5)).toBe('20 more, call again with limit/offset.');
  });

  it('keeps only changed diff lines, at most MAX_DIFF_LINES', () => {
    const diff = [
      '--- a/x',
      '+++ b/x',
      '@@ -1,3 +1,3 @@',
      ' same',
      ...Array.from({ length: 60 }, (_, i) => `+line ${String(i)}`),
    ].join('\n');
    const out = compactDiff(diff).split('\n');
    expect(out).not.toContain(' same');
    expect(out).toHaveLength(MAX_DIFF_LINES + 1);
    expect(out.at(-1)).toBe('... 23 more diff lines');
  });

  it('scores like the dashboard and counts by severity', () => {
    const list = [issue({ severity: 'critical' }), issue(), issue({ severity: 'low' })];
    expect(healthScore(list)).toBe(100 - 25 - 10 - 2);
    expect(severityCounts(list)).toBe('critical 1, high 1, low 1');
    expect(severityCounts([])).toBe('none');
  });
});

describe('isHeadless', () => {
  it('is true in CI and on Linux without a display', () => {
    expect(isHeadless({ CI: 'true' }, 'win32')).toBe(true);
    expect(isHeadless({}, 'linux')).toBe(true);
    expect(isHeadless({ DISPLAY: ':0' }, 'linux')).toBe(false);
    expect(isHeadless({ CI: 'false' }, 'darwin')).toBe(false);
  });
});

describe('get_dashboard_url', () => {
  const tool = TOOLS.find((t) => t.name === 'get_dashboard_url');
  const url = 'http://127.0.0.1:4311/#token=abc';
  const run = async (openUrl: (u: string) => boolean, openedAt = 0) => {
    const state = { confirmedApply: false, dashboardOpenedAt: openedAt };
    const ctx = { dashboardUrl: () => Promise.resolve(url), openUrl, state };
    const out = await tool?.run({} as unknown as Session, {}, ctx);
    return { out, state };
  };

  it('opens the browser and returns one short line', async () => {
    const opened: string[] = [];
    const { out } = await run((u) => opened.push(u) > 0);
    expect(out).toBe(`${url} Dashboard open. Details are there.`);
    expect(opened).toEqual([url]);
  });

  it('still answers when opening is off or fails, and does not reopen within a minute', async () => {
    expect((await run(() => false)).out).toBe(`${url} Open this link. Details are there.`);
    const opened: string[] = [];
    const { out } = await run((u) => opened.push(u) > 0, Date.now());
    expect(out).toBe(`${url} Dashboard open. Details are there.`);
    expect(opened).toEqual([]);
  });
});
