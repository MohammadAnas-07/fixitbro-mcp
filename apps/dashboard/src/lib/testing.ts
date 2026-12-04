import type { DashboardState, Issue, Run } from '@fixitbro/shared/wire';
import { countIssues } from './counts';

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

export function makeIssue(patch: Partial<Issue> = {}): Issue {
  const now = new Date().toISOString();
  return {
    id: uuid(),
    run_id: uuid(),
    fingerprint: `fp-${String(n)}`,
    type: 'console',
    severity: 'medium',
    title: 'Something broke',
    file: 'app.js',
    line: 1,
    evidence_redacted: '',
    fix_kind: 'manual',
    fix_hint: 'Look at it.',
    prod_risk: 'Users see an error.',
    status: 'found',
    count: 1,
    details: {},
    created_at: now,
    updated_at: now,
    ...patch,
  };
}

export function makeRun(patch: Partial<Run> = {}): Run {
  return {
    id: uuid(),
    target_url: 'http://localhost:3000/',
    started_at: new Date().toISOString(),
    finished_at: null,
    status: 'running',
    summary: {
      by_severity: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
      by_status: { found: 0, fixing: 0, fixed: 0, verified: 0, failed: 0, ignored: 0 },
    },
    ...patch,
  };
}

export function makeState(issues: Issue[] = []): DashboardState {
  return {
    target_url: 'http://localhost:3000/',
    scanning: false,
    last_event_id: 0,
    runs: [],
    issues,
    counts: countIssues(issues),
    fixing: false,
    fixes: [],
    fix_runs: [],
  };
}
