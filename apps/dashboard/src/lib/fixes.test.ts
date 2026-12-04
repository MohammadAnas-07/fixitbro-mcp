import type { Fix, FixRun } from '@fixitbro/shared/wire';
import { describe, expect, it } from 'vitest';
import {
  activeRun,
  announceFix,
  fixActionState,
  fixLine,
  fixTone,
  groupFixHistory,
  latestFix,
  newUndoOffer,
  runLine,
} from './fixes';

const now = new Date().toISOString();
const fix = (over: Partial<Fix> = {}): Fix => ({
  id: crypto.randomUUID(),
  issue_id: '00000000-0000-4000-8000-000000000001',
  run_id: null,
  plan_id: crypto.randomUUID(),
  source: 'autofix',
  summary: 'Add lang',
  risk: 'low',
  needs_review: false,
  diff: '',
  files: [{ path: 'index.html', before: 'a'.repeat(64), after: null }],
  backup_path: '.fixitbro/backups/x',
  status: 'fixing',
  step: 'Backing up',
  reason: null,
  created_at: now,
  updated_at: now,
  ...over,
});
const run = (over: Partial<FixRun> = {}): FixRun => ({
  id: crypto.randomUUID(),
  status: 'running',
  total: 8,
  done: 3,
  fix_ids: [],
  started_at: now,
  finished_at: null,
  ...over,
});

describe('fix selectors', () => {
  it('finds the newest fix of an issue and the running fix_all', () => {
    const a = fix();
    expect(latestFix({ fixes: [a, fix()] }, a.issue_id)).toBe(a);
    expect(latestFix({ fixes: [] }, a.issue_id)).toBeNull();
    const r = run();
    expect(activeRun({ fix_runs: [run({ status: 'done' }), r] })).toBe(r);
    expect(runLine(r)).toBe('3 of 8 fixed');
  });

  it('shows the step while running, then the status and reason', () => {
    expect(fixLine(fix())).toBe('Backing up…');
    const failed = fix({ status: 'rolled_back', step: null, reason: 'VERIFY_COMMAND failed' });
    expect(fixLine(failed)).toBe('Rolled back');
    expect(announceFix(failed, 'Missing lang')).toBe(
      'Missing lang: Rolled back. VERIFY_COMMAND failed',
    );
  });

  it('offers undo once when a single fix lands or a fix_all run ends', () => {
    const f = fix();
    const done = { ...f, status: 'verified' as const, step: null };
    expect(newUndoOffer({ fixes: [f], fix_runs: [] }, { fixes: [done], fix_runs: [] })).toEqual({
      id: f.id,
      label: 'Fix applied.',
    });
    expect(
      newUndoOffer({ fixes: [done], fix_runs: [] }, { fixes: [done], fix_runs: [] }),
    ).toBeNull();

    const r = run();
    const member = { ...done, run_id: r.id };
    const ended = { ...r, status: 'done' as const, done: 8, fix_ids: [member.id] };
    expect(
      newUndoOffer({ fixes: [member], fix_runs: [r] }, { fixes: [member], fix_runs: [ended] }),
    ).toEqual({ id: r.id, label: 'Fix all changed 1 issues.' });
  });
});

describe('fixActionState / groupFixHistory', () => {
  it('offers Fix only for open autofix issues while nothing runs; explains the rest', () => {
    const open = { fix_kind: 'autofix' as const, status: 'found' as const };
    expect(fixActionState(open, null, false)).toEqual({
      canFix: true,
      canUndo: false,
      nextStep: null,
    });
    expect(fixActionState(open, null, true).canFix).toBe(false);
    expect(fixActionState(open, fix(), false).canFix).toBe(false); // its own fix is mid-flight
    expect(fixActionState(open, fix({ status: 'verified', step: null }), false).canUndo).toBe(true);
    expect(fixActionState({ fix_kind: 'assisted', status: 'found' }, null, false).nextStep).toMatch(
      /apply_fix/,
    );
    expect(
      fixActionState({ fix_kind: 'manual', status: 'ignored' }, null, false).nextStep,
    ).toBeNull();
  });

  it('groups fixes under their run and offers Undo run only while something is applied', () => {
    const r = run({ status: 'done' });
    const applied = fix({ run_id: r.id, status: 'verified', step: null });
    const single = fix({ status: 'failed', step: null });
    const grouped = groupFixHistory([r], [applied, single]);
    expect(grouped.runs).toEqual([{ run: r, fixes: [applied], canUndo: true }]);
    expect(grouped.single).toEqual([single]);
    expect(groupFixHistory([r], [{ ...applied, status: 'undone' }]).runs[0]?.canUndo).toBe(false);
    expect(fixTone(single)).toBe('bad');
    expect(fixTone(applied)).toBe('good');
  });
});
