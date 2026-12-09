import { describe, expect, it } from 'vitest';
import { activity } from './activity';
import { makeIssue, makeRun, makeState } from './testing';

const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();

describe('activity', () => {
  it('merges scans and found issues, newest first, capped', () => {
    const issue = makeIssue({ title: 'Missing title', severity: 'high', created_at: at(5) });
    const run = makeRun({
      status: 'done',
      started_at: at(1),
      finished_at: at(9),
      summary: { ...makeRun().summary, by_severity: { ...makeRun().summary.by_severity, high: 1 } },
    });
    const state = { ...makeState([issue]), runs: [run] };
    expect(activity(state).map((a) => a.text)).toEqual([
      'Scan finished: 1 issues',
      'High found: Missing title',
    ]);
    expect(activity(state, 1)).toHaveLength(1);
  });

  it('says when a scan could not reach the app', () => {
    const run = makeRun({ status: 'failed', finished_at: at(3) });
    expect(activity({ ...makeState(), runs: [run] })[0]?.text).toBe(
      'Scan failed: app not responding',
    );
  });
});
