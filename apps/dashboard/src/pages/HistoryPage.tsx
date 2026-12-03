import type { RunStatus } from '@fixitbro/shared/wire';
import { StateBox } from '../components/States';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { timeAgo } from '../lib/format';

const RUN_LABEL: Record<RunStatus, string> = {
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function HistoryPage() {
  const { runs } = useLoadedDashboard();
  return (
    <div className="flex flex-col gap-3 p-4">
      <h1 className="text-xl font-semibold">History</h1>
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
                className="flex min-h-14 flex-wrap items-center gap-4 rounded-lg border border-line bg-panel px-3 py-2 text-sm"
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
    </div>
  );
}
