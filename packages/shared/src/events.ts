import { z } from 'zod';
import {
  FixRunSchema,
  FixSchema,
  IssueSchema,
  LocalTargetUrlSchema,
  RunSchema,
} from './schemas.js';

// Event bus payloads (docs/architecture.md §3, §7). Also the SSE wire format.

export const EventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('issue.found'), issue: IssueSchema }),
  z.object({ type: z.literal('issue.updated'), issue: IssueSchema }),
  // Every status or step change of a fix (fixing -> fixed -> verified | failed | rolled_back).
  z.object({ type: z.literal('fix.updated'), fix: FixSchema }),
  // fix_all progress: `done` of `total` fixes finished.
  z.object({ type: z.literal('fix_run.updated'), run: FixRunSchema }),
  // A dashboard-started fix or fix_all failed before it could record a fix (e.g. stale plan).
  z.object({
    type: z.literal('fix.failed'),
    issue_id: z.uuid().nullable(),
    reason: z.string().max(500),
    at: z.iso.datetime(),
  }),
  z.object({
    type: z.literal('scan.progress'),
    run_id: z.uuid(),
    scanner: z.string().min(1),
    done: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
  }),
  z.object({ type: z.literal('scan.started'), run: RunSchema }),
  z.object({ type: z.literal('scan.finished'), run: RunSchema }),
  // What the AI client is doing, for the live dashboard. Never carries tool arguments.
  z.object({
    type: z.literal('tool.called'),
    tool: z.string().regex(/^[a-z][a-z_]{0,63}$/),
    status: z.enum(['started', 'ok', 'failed']),
    at: z.iso.datetime({ offset: true }),
  }),
  z.object({
    type: z.literal('target.offline'),
    target_url: LocalTargetUrlSchema,
    reason: z.string(),
  }),
]);
export type FixItBroEvent = z.infer<typeof EventSchema>;
export type EventType = FixItBroEvent['type'];
