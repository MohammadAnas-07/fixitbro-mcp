import type { DashboardState, Fix, FixRun, FixStatus } from '@fixitbro/shared/wire';

export const FIX_STATUS_LABEL: Record<FixStatus, string> = {
  fixing: 'Fixing',
  fixed: 'Fixed',
  verified: 'Verified',
  failed: 'Failed',
  rolled_back: 'Rolled back',
  undone: 'Undone',
};

/** Statuses whose changes are on disk and can be undone. */
export const UNDOABLE: ReadonlySet<FixStatus> = new Set(['fixed', 'verified']);

/** Newest fix for an issue (state.fixes is newest first). */
export function latestFix(state: Pick<DashboardState, 'fixes'>, issueId: string): Fix | null {
  return state.fixes.find((f) => f.issue_id === issueId) ?? null;
}

/** Newest fix per issue id. */
export function latestFixes(state: Pick<DashboardState, 'fixes'>): Map<string, Fix> {
  const map = new Map<string, Fix>();
  for (const f of state.fixes) if (!map.has(f.issue_id)) map.set(f.issue_id, f);
  return map;
}

/** The fix_all run in progress, or null. */
export function activeRun(state: Pick<DashboardState, 'fix_runs'>): FixRun | null {
  return state.fix_runs.find((r) => r.status === 'running') ?? null;
}

/** "Applying", "Verified", "Failed: <reason>" for a row or the detail panel. */
export function fixLine(fix: Fix): string {
  if (fix.step !== null) return `${fix.step}…`;
  return FIX_STATUS_LABEL[fix.status];
}

/** Screen-reader text for a fix change. */
export function announceFix(fix: Fix, title: string): string {
  if (fix.step !== null) return `${title}: ${fix.step}`;
  const reason = fix.reason === null ? '' : ` ${fix.reason}`;
  return `${title}: ${FIX_STATUS_LABEL[fix.status]}.${reason}`;
}

export function runLine(run: FixRun): string {
  return `${String(run.done)} of ${String(run.total)} fixed`;
}

export interface UndoOffer {
  /** Fix id, or fix_all run id. */
  id: string;
  label: string;
}

/**
 * What finished between two states and can be undone: a fix_all run that just ended, or a
 * single fix that just reached fixed/verified. Null when nothing new finished.
 */
export function newUndoOffer(
  prev: Pick<DashboardState, 'fixes' | 'fix_runs'>,
  next: Pick<DashboardState, 'fixes' | 'fix_runs'>,
): UndoOffer | null {
  for (const run of next.fix_runs) {
    const before = prev.fix_runs.find((r) => r.id === run.id);
    if (run.status === 'done' && before?.status === 'running' && run.fix_ids.length > 0) {
      const applied = next.fixes.filter(
        (f) => f.run_id === run.id && UNDOABLE.has(f.status),
      ).length;
      if (applied > 0) return { id: run.id, label: `Fix all changed ${String(applied)} issues.` };
    }
  }
  for (const fix of next.fixes) {
    if (fix.run_id !== null || !UNDOABLE.has(fix.status) || fix.step !== null) continue;
    const before = prev.fixes.find((f) => f.id === fix.id);
    if (before === undefined || before.status === 'fixing' || before.step !== null) {
      return { id: fix.id, label: 'Fix applied.' };
    }
  }
  return null;
}
