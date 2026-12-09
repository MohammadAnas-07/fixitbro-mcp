import { z } from 'zod';
import { isLocalTargetUrl } from './target.js';

// Field names match docs/database.md so stored JSON maps 1:1.

export const SeveritySchema = z.enum(['critical', 'high', 'medium', 'low', 'info']);
export type Severity = z.infer<typeof SeveritySchema>;

export const IssueTypeSchema = z.enum([
  'console',
  'network',
  'server_log',
  'secret',
  'exposure',
  'header',
  'seo',
  'asset',
  'dependency',
  'dev_prod',
]);
export type IssueType = z.infer<typeof IssueTypeSchema>;

/** autofix: FixItBro can write the change; assisted: suggested diff to review; manual: a person must act. */
export const FixKindSchema = z.enum(['autofix', 'assisted', 'manual']);
export type FixKind = z.infer<typeof FixKindSchema>;

/** What get_fix_prompt builds a prompt for. */
export const PromptKindSchema = z.enum([
  'seo',
  'ui_ux',
  'security',
  'performance',
  'errors',
  'system_design',
  'top_issues',
]);
export type PromptKind = z.infer<typeof PromptKindSchema>;

const ALL_TYPES: readonly IssueType[] = [
  'console',
  'network',
  'server_log',
  'secret',
  'exposure',
  'header',
  'seo',
  'asset',
  'dependency',
  'dev_prod',
];

/**
 * Issue types each prompt kind covers. system_design (a review plan, no code changes) and
 * top_issues (fix the most severe findings) cover all of them.
 */
export const PROMPT_KIND_TYPES: Record<PromptKind, readonly IssueType[]> = {
  seo: ['seo'],
  ui_ux: ['asset'],
  security: ['secret', 'exposure', 'header', 'dev_prod', 'dependency'],
  performance: ['asset'],
  errors: ['console', 'network', 'server_log'],
  system_design: ALL_TYPES,
  top_issues: ALL_TYPES,
};

/** The prompt kind for one issue (asset issues get the performance prompt). */
export function promptKindOf(type: IssueType): PromptKind {
  const order: PromptKind[] = ['seo', 'security', 'performance', 'errors'];
  return order.find((k) => PROMPT_KIND_TYPES[k].includes(type)) ?? 'system_design';
}

export const IssueStatusSchema = z.enum([
  'found',
  'fixing',
  'fixed',
  'verified',
  'failed',
  'ignored',
]);
export type IssueStatus = z.infer<typeof IssueStatusSchema>;

export const RunStatusSchema = z.enum(['running', 'done', 'failed', 'cancelled']);
export type RunStatus = z.infer<typeof RunStatusSchema>;

/** fixing -> fixed -> verified | failed | rolled_back; undone after undo_fix. */
export const FixStatusSchema = z.enum([
  'fixing',
  'fixed',
  'verified',
  'failed',
  'rolled_back',
  'undone',
]);
export type FixStatus = z.infer<typeof FixStatusSchema>;

const timestamp = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();

export const LocalTargetUrlSchema = z
  .string()
  .refine(isLocalTargetUrl, 'must be an http(s) URL on localhost, 127.0.0.1 or [::1]');

export const RunSummarySchema = z.object({
  by_severity: z.record(SeveritySchema, count),
  by_status: z.record(IssueStatusSchema, count),
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const RunSchema = z.object({
  id: z.uuid(),
  target_url: LocalTargetUrlSchema,
  started_at: timestamp,
  finished_at: timestamp.nullable(),
  status: RunStatusSchema,
  summary: RunSummarySchema,
});
export type Run = z.infer<typeof RunSchema>;

/** Last suggestion from read_file_and_fix, kept so the dashboard can show it without file access. */
export const SuggestionSchema = z.object({
  cause: z.string(),
  diff: z.string().nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

export const IssueSchema = z.object({
  id: z.uuid(),
  run_id: z.uuid(),
  fingerprint: z.string().min(1),
  type: IssueTypeSchema,
  severity: SeveritySchema,
  title: z.string().min(1),
  file: z.string().min(1).nullable(),
  line: z.number().int().positive().nullable(),
  evidence_redacted: z.string(),
  // Defaults keep issues.json files written before chunk 3 loadable.
  fix_kind: FixKindSchema.default('manual'),
  /** Short next step. */
  fix_hint: z.string().min(1).default('Run the scan again for a fix hint.'),
  /** One plain sentence: why this hurts in production. */
  prod_risk: z.string().min(1).default('Not assessed (saved by an older version).'),
  status: IssueStatusSchema,
  /** Times seen in the latest run that saw it. */
  count: z.number().int().positive(),
  /** Small typed facts per issue type (kind, column, method, status, cause...). */
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  suggestion: SuggestionSchema.optional(),
  created_at: timestamp,
  updated_at: timestamp,
});
export type Issue = z.infer<typeof IssueSchema>;

export const FixRiskSchema = z.enum(['low', 'medium']);
export type FixRisk = z.infer<typeof FixRiskSchema>;

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);

/** One applied change set for one issue. The diff is redacted; the backup is not (local only). */
export const FixSchema = z.object({
  id: z.uuid(),
  issue_id: z.uuid(),
  /** The fix_all run this belongs to, or null for a single fix. */
  run_id: z.uuid().nullable(),
  plan_id: z.uuid(),
  /** autofix: FixItBro's own fixer; ai: edits submitted by the AI client through apply_fix. */
  source: z.enum(['autofix', 'ai']),
  summary: z.string(),
  risk: FixRiskSchema,
  needs_review: z.boolean(),
  diff: z.string(),
  /** Root-relative paths with the hash before the fix and after it (null until written). */
  files: z
    .array(z.object({ path: z.string().min(1), before: sha256, after: sha256.nullable() }))
    .min(1)
    .max(25),
  backup_path: z.string().min(1),
  status: FixStatusSchema,
  /** What is happening now ("Backing up", "Applying", "Re-scanning", "Verifying"), null when done. */
  step: z.string().nullable(),
  /** Why it failed, rolled back or could not be undone. */
  reason: z.string().nullable(),
  created_at: timestamp,
  updated_at: timestamp,
});
export type Fix = z.infer<typeof FixSchema>;

/** One fix_all call. */
export const FixRunSchema = z.object({
  id: z.uuid(),
  status: z.enum(['running', 'done', 'undone']),
  total: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
  fix_ids: z.array(z.uuid()),
  started_at: timestamp,
  finished_at: timestamp.nullable(),
});
export type FixRun = z.infer<typeof FixRunSchema>;

export const EvidenceSchema = z.object({
  issue_id: z.uuid(),
  updated_at: timestamp,
  /** Redacted raw records (stack, location, request), newest first. */
  samples: z.array(z.string()).max(5),
});
export type Evidence = z.infer<typeof EvidenceSchema>;
