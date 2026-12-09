import type { DashboardState } from '@fixitbro/shared/wire';
import { FIX_STATUS_LABEL, runLine } from './fixes';
import { SEVERITY_LABEL } from './format';

export interface ActivityItem {
  id: string;
  at: string;
  /** What happened, in a few words. */
  text: string;
}

/**
 * Recent activity, newest first, built from the state the dashboard already has: scans started
 * and finished, issues found, fixes and Fix all runs. Updates live as events fold into the state.
 */
export function activity(
  state: Pick<DashboardState, 'runs' | 'issues' | 'fixes' | 'fix_runs'>,
  limit = 6,
): ActivityItem[] {
  const title = (id: string) => state.issues.find((i) => i.id === id)?.title ?? 'an issue';
  const items: ActivityItem[] = [
    ...state.runs.map((r): ActivityItem => {
      const found = Object.values(r.summary.by_severity).reduce((a, b) => a + b, 0);
      const text =
        r.status === 'running'
          ? 'Scan started'
          : r.status === 'done'
            ? `Scan finished: ${String(found)} issues`
            : r.status === 'failed'
              ? 'Scan failed: app not responding'
              : 'Scan cancelled';
      return {
        id: `run-${r.id}`,
        at: r.finished_at ?? r.started_at,
        text,
      };
    }),
    ...state.issues.map((i): ActivityItem => ({
      id: `issue-${i.id}`,
      at: i.created_at,
      text: `${SEVERITY_LABEL[i.severity]} found: ${i.title}`,
    })),
    ...state.fixes
      .filter((f) => f.run_id === null)
      .map((f): ActivityItem => ({
        id: `fix-${f.id}`,
        at: f.updated_at,
        text: `${f.step === null ? FIX_STATUS_LABEL[f.status] : `${f.step}…`}: ${title(f.issue_id)}`,
      })),
    ...state.fix_runs.map((r): ActivityItem => ({
      id: `fixrun-${r.id}`,
      at: r.finished_at ?? r.started_at,
      text: `Fix all ${r.status === 'running' ? 'running' : r.status}: ${runLine(r)}`,
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}
