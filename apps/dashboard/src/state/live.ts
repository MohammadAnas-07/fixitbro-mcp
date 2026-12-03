import type { DashboardState, FixItBroEvent } from '@fixitbro/shared/wire';
import { countIssues } from '../lib/counts';

export interface LiveInfo {
  /** Null when no scan runs. total 0 = started, scanners not reported yet. */
  progress: { done: number; total: number; scanner: string | null } | null;
  offline: boolean;
  tool: { tool: string; status: 'started' | 'ok' | 'failed'; at: string } | null;
  /** Ids that arrived over SSE, for the slide-in. */
  fresh: readonly string[];
}

export type LiveState = DashboardState & { live: LiveInfo };

export const initialLive: LiveInfo = { progress: null, offline: false, tool: null, fresh: [] };

const MAX_FRESH = 8;

export function withLive(state: DashboardState, prev?: LiveInfo): LiveState {
  return {
    ...state,
    live: {
      ...(prev ?? initialLive),
      progress: state.scanning ? (prev?.progress ?? { done: 0, total: 0, scanner: null }) : null,
    },
  };
}

/** Pure reducer: folds one SSE event into the cached dashboard state. */
export function applyEvent(state: DashboardState | LiveState, event: FixItBroEvent): LiveState {
  const s: LiveState = 'live' in state ? state : withLive(state);
  switch (event.type) {
    case 'issue.found':
    case 'issue.updated': {
      const issues = [event.issue, ...s.issues.filter((i) => i.id !== event.issue.id)];
      const fresh =
        event.type === 'issue.found'
          ? [event.issue.id, ...s.live.fresh].slice(0, MAX_FRESH)
          : s.live.fresh;
      return { ...s, issues, counts: countIssues(issues), live: { ...s.live, fresh } };
    }
    case 'scan.started':
      return {
        ...s,
        scanning: true,
        runs: [event.run, ...s.runs.filter((r) => r.id !== event.run.id)],
        live: { ...s.live, progress: { done: 0, total: 0, scanner: null } },
      };
    case 'scan.progress':
      return {
        ...s,
        live: {
          ...s.live,
          progress: { done: event.done, total: event.total, scanner: event.scanner },
        },
      };
    case 'scan.finished':
      return {
        ...s,
        scanning: false,
        runs: [event.run, ...s.runs.filter((r) => r.id !== event.run.id)],
        live: {
          ...s.live,
          progress: null,
          offline: event.run.status === 'failed' ? s.live.offline : false,
        },
      };
    case 'target.offline':
      return { ...s, live: { ...s.live, offline: true } };
    case 'tool.called':
      return {
        ...s,
        live: { ...s.live, tool: { tool: event.tool, status: event.status, at: event.at } },
      };
    case 'fix.started':
    case 'fix.done':
      return s;
  }
}
