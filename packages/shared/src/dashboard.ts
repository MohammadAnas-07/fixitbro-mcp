import { z } from 'zod';
import {
  FixRunSchema,
  FixSchema,
  IssueSchema,
  IssueStatusSchema,
  RunSchema,
  SeveritySchema,
  type Issue,
  type IssueStatus,
} from './schemas.js';

const count = z.number().int().nonnegative();

/** GET /api/state: what the dashboard needs on load and after an SSE `reset`. */
export const DashboardStateSchema = z.object({
  target_url: z.string(),
  scanning: z.boolean(),
  /** Pass as Last-Event-ID when opening /api/events so nothing between the two is lost. */
  last_event_id: count,
  /** Newest first. */
  runs: z.array(RunSchema),
  issues: z.array(IssueSchema),
  /** A fix or fix_all is in progress (one at a time). */
  fixing: z.boolean(),
  /** Newest first. */
  fixes: z.array(FixSchema),
  /** Newest first. */
  fix_runs: z.array(FixRunSchema),
  counts: z.object({
    total: count,
    /** Not verified and not ignored. */
    open: count,
    by_severity: z.record(SeveritySchema, count),
    by_status: z.record(IssueStatusSchema, count),
  }),
});
export type DashboardState = z.infer<typeof DashboardStateSchema>;

const CLOSED: ReadonlySet<IssueStatus> = new Set(['verified', 'ignored']);

/** Counts for the dashboard. Open = not verified and not ignored; severity counts open only. */
export function countIssues(issues: readonly Issue[]): DashboardState['counts'] {
  const zero = <K extends string>(keys: readonly K[]) =>
    Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  const bySeverity = zero(SeveritySchema.options);
  const byStatus = zero(IssueStatusSchema.options);
  let open = 0;
  for (const issue of issues) {
    byStatus[issue.status] += 1;
    if (CLOSED.has(issue.status)) continue;
    open += 1;
    bySeverity[issue.severity] += 1;
  }
  return { total: issues.length, open, by_severity: bySeverity, by_status: byStatus };
}
