import type { RunStatus } from '@fixitbro/shared/wire';
import { FixHistory } from '../components/fix/FixHistory';
import { StateBox } from '../components/States';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { fixErrorText, useUndo } from '../hooks/useFixes';
import { groupFixHistory } from '../lib/fixes';
import { timeAgo } from '../lib/format';

const RUN_LABEL: Record<RunStatus, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function HistoryPage() {
  const { runs, fixes, fix_runs: fixRuns, issues, fixing } = useLoadedDashboard();
  const undo = useUndo();
  const titleOf = (id: string) => issues.find((i) => i.id === id)?.title ?? 'Issue';
  return (
    <div className="mx-auto flex w-full max-w-300 flex-col gap-6 p-6">
      <h1 className="font-display text-title">History</h1>
      <section className="flex flex-col gap-2" aria-labelledby="h-fixes">
        <h2 id="h-fixes" className="label-mono">
          Fixes
        </h2>
        <FixHistory
          {...groupFixHistory(fixRuns, fixes)}
          titleOf={titleOf}
          busy={fixing}
          pendingId={undo.isPending ? undo.variables : null}
          onUndo={(id) => {
            undo.mutate(id);
          }}
        />
        {undo.error !== null && (
          <p role="alert" className="text-sm text-sev-critical">
            {fixErrorText(undo.error)}
          </p>
        )}
      </section>
      <section className="flex flex-col gap-2" aria-labelledby="h-scans">
        <h2 id="h-scans" className="label-mono">
          Scans
        </h2>
        {runs.length === 0 ? (
          <StateBox icon="search" title="No scans yet">
            Runs appear here after the first scan.
          </StateBox>
        ) : (
          <ul className="flex flex-col gap-2">
            {runs.map((run) => {
              const found = Object.values(run.summary.by_severity).reduce((a, b) => a + b, 0);
              const secs =
                run.finished_at === null
                  ? null
                  : Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000);
              return (
                <li
                  key={run.id}
                  className="flex min-h-14 flex-wrap items-center gap-4 rounded-card border border-line bg-panel px-4 py-2 text-sm"
                >
                  <span className="font-medium">{RUN_LABEL[run.status]}</span>
                  <span className="text-muted">{timeAgo(run.started_at)}</span>
                  <span className="text-muted">
                    {secs === null ? 'in progress' : `${String(secs)} s`}
                  </span>
                  <span className="ml-auto">{found} issues</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
