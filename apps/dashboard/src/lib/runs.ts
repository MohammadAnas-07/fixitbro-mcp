import type { Run } from '@fixitbro/shared/wire';

export type RunSortKey = 'when' | 'status' | 'duration' | 'issues';
export interface RunSort {
  key: RunSortKey;
  dir: 'asc' | 'desc';
}

/** Seconds a finished scan took, or null while it runs. */
export function runSeconds(run: Run): number | null {
  if (run.finished_at === null) return null;
  return Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000);
}

/** Issues the scan found, every severity. */
export function runIssues(run: Run): number {
  return Object.values(run.summary.by_severity).reduce((a, b) => a + b, 0);
}

const VALUE: Record<RunSortKey, (r: Run) => number | string> = {
  when: (r) => r.started_at,
  status: (r) => r.status,
  // Running scans sort as the longest.
  duration: (r) => runSeconds(r) ?? Number.MAX_SAFE_INTEGER,
  issues: runIssues,
};

/** A sorted copy; ties keep newest first. */
export function sortRuns(runs: readonly Run[], sort: RunSort): Run[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  const get = VALUE[sort.key];
  return [...runs].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    const by = x < y ? -1 : x > y ? 1 : 0;
    return sign * by || b.started_at.localeCompare(a.started_at);
  });
}

/** Clicking a column: the same column flips direction; a new one starts descending (newest, most). */
export function nextSort(sort: RunSort, key: RunSortKey): RunSort {
  if (sort.key === key) return { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: key === 'status' ? 'asc' : 'desc' };
}
