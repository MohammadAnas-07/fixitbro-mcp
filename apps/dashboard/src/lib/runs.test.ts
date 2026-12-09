import { describe, expect, it } from 'vitest';
import { nextSort, runIssues, runSeconds, sortRuns } from './runs';
import { makeRun } from './testing';

const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const summary = (high: number) => ({
  ...makeRun().summary,
  by_severity: { ...makeRun().summary.by_severity, high },
});

describe('runs table helpers', () => {
  const a = makeRun({
    status: 'done',
    started_at: at(0),
    finished_at: at(10),
    summary: summary(3),
  });
  const b = makeRun({
    status: 'failed',
    started_at: at(20),
    finished_at: at(22),
    summary: summary(0),
  });
  const c = makeRun({
    status: 'running',
    started_at: at(30),
    finished_at: null,
    summary: summary(1),
  });

  it('duration and issue count', () => {
    expect(runSeconds(a)).toBe(10);
    expect(runSeconds(c)).toBeNull();
    expect(runIssues(a)).toBe(3);
  });

  it('sorts by any column in either direction', () => {
    const ids = (runs: ReturnType<typeof sortRuns>) => runs.map((r) => r.id);
    expect(ids(sortRuns([a, b, c], { key: 'when', dir: 'desc' }))).toEqual([c.id, b.id, a.id]);
    expect(ids(sortRuns([a, b, c], { key: 'issues', dir: 'desc' }))).toEqual([a.id, c.id, b.id]);
    expect(ids(sortRuns([a, b, c], { key: 'duration', dir: 'asc' }))).toEqual([b.id, a.id, c.id]);
    expect(ids(sortRuns([a, b, c], { key: 'status', dir: 'asc' }))).toEqual([a.id, b.id, c.id]);
  });

  it('same column flips, a new column starts descending', () => {
    expect(nextSort({ key: 'when', dir: 'desc' }, 'when')).toEqual({ key: 'when', dir: 'asc' });
    expect(nextSort({ key: 'when', dir: 'asc' }, 'issues')).toEqual({ key: 'issues', dir: 'desc' });
  });
});
