import { z } from 'zod';
import {
  FixRiskSchema,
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

/** POST /api/issues/:id/dry-run: a stored plan (15 min) the dashboard may apply by id. */
export const FixPlanViewSchema = z.object({
  planId: z.uuid(),
  issueId: z.uuid(),
  summary: z.string(),
  risk: FixRiskSchema,
  needs_review: z.boolean(),
  needs_restart: z.boolean(),
  files: z.array(z.string()),
  /** Unified diff, redacted. */
  diff: z.string(),
});
export type FixPlanView = z.infer<typeof FixPlanViewSchema>;

const SkippedSchema = z.object({ issueId: z.uuid(), title: z.string(), reason: z.string() });

/** POST /api/fix-all {confirm:false}: what Fix all would change. Writes nothing. */
export const FixAllPreviewSchema = z.object({
  plans: z.array(FixPlanViewSchema),
  files: z.array(z.string()),
  manual: z.array(SkippedSchema),
  needs_ai: z.array(SkippedSchema),
});
export type FixAllPreview = z.infer<typeof FixAllPreviewSchema>;
