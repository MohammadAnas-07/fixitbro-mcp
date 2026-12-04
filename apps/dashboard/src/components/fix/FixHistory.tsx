import type { Fix, FixRun } from '@fixitbro/shared/wire';
import { FIX_STATUS_LABEL, runLine, UNDOABLE } from '../../lib/fixes';
import { timeAgo } from '../../lib/format';
import { Button } from '../Button';
import { Icon } from '../Icon';
import { StateBox } from '../States';

const RUN_STATUS: Record<FixRun['status'], string> = {
  running: 'Running',
  done: 'Done',
  undone: 'Undone',
};

function FixRow({
  fix,
  title,
  canUndo,
  pending,
  onUndo,
}: {
  fix: Fix;
  title: string;
  canUndo: boolean;
  pending: boolean;
  onUndo: () => void;
}) {
  const failed = fix.status === 'failed' || fix.status === 'rolled_back';
  return (
    <li
      className="flex min-h-11 flex-wrap items-center gap-3 px-3 py-2 text-sm"
      data-testid="history-fix"
    >
      <span
        className={
          failed ? 'text-sev-critical' : UNDOABLE.has(fix.status) ? 'text-ok' : 'text-muted'
        }
      >
        {FIX_STATUS_LABEL[fix.status]}
      </span>
      <span className="min-w-0 flex-1 break-words">
        {title}
        <span className="block font-mono text-xs text-muted">
          {fix.files.map((f) => f.path).join(', ')}
        </span>
        {fix.reason !== null && <span className="block text-xs text-muted">{fix.reason}</span>}
      </span>
      <span className="text-xs text-muted">{timeAgo(fix.created_at)}</span>
      {canUndo && (
        <Button onClick={onUndo} loading={pending} aria-label={`Undo fix: ${title}`}>
          <Icon name="undo" />
          Undo
        </Button>
      )}
    </li>
  );
}

/** Fix runs (fix_all) and single fixes, newest first, each with Undo while it can be undone. */
export function FixHistory({
  runs,
  fixes,
  titleOf,
  busy,
  pendingId,
  onUndo,
}: {
  runs: readonly FixRun[];
  fixes: readonly Fix[];
  titleOf: (issueId: string) => string;
  busy: boolean;
  pendingId: string | null;
  onUndo: (id: string) => void;
}) {
  if (fixes.length === 0) {
    return (
      <StateBox icon="check" title="No fixes yet">
        Fixes and Fix all runs appear here, with Undo.
      </StateBox>
    );
  }
  const single = fixes.filter((f) => f.run_id === null);
  const row = (fix: Fix) => (
    <FixRow
      key={fix.id}
      fix={fix}
      title={titleOf(fix.issue_id)}
      canUndo={UNDOABLE.has(fix.status) && !busy}
      pending={pendingId === fix.id}
      onUndo={() => {
        onUndo(fix.id);
      }}
    />
  );
  return (
    <div className="flex flex-col gap-3">
      {runs.map((run) => {
        const members = fixes.filter((f) => f.run_id === run.id);
        const undoable = members.some((f) => UNDOABLE.has(f.status));
        return (
          <section
            key={run.id}
            aria-label={`Fix all run, ${timeAgo(run.started_at)}`}
            className="rounded-lg border border-line bg-panel"
          >
            <header className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2 text-sm">
              <span className="font-medium">Fix all</span>
              <span className="text-muted">{RUN_STATUS[run.status]}</span>
              <span className="text-muted">{runLine(run)}</span>
              <span className="text-muted">{timeAgo(run.started_at)}</span>
              {undoable && run.status === 'done' && (
                <Button
                  className="ml-auto"
                  onClick={() => {
                    onUndo(run.id);
                  }}
                  loading={pendingId === run.id}
                  disabled={busy}
                >
                  <Icon name="undo" />
                  Undo run
                </Button>
              )}
            </header>
            <ul className="divide-y divide-line">{members.map(row)}</ul>
          </section>
        );
      })}
      {single.length > 0 && (
        <section aria-label="Single fixes" className="rounded-lg border border-line bg-panel">
          <ul className="divide-y divide-line">{single.map(row)}</ul>
        </section>
      )}
    </div>
  );
}
