import { FixHistory } from '../components/fix/FixHistory';
import { ScansTable } from '../components/ScansTable';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { fixErrorText, useUndo } from '../hooks/useFixes';
import { groupFixHistory } from '../lib/fixes';

export function HistoryPage() {
  const { runs, fixes, fix_runs: fixRuns, issues, fixing } = useLoadedDashboard();
  const undo = useUndo();
  const titleOf = (id: string) => issues.find((i) => i.id === id)?.title ?? 'Issue';
  return (
    <div className="mx-auto flex w-full max-w-300 flex-col gap-6 p-6 max-sm:p-4">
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
          <p className="rounded-card border border-line bg-panel p-4 text-sm text-muted">
            No scans yet. Press Scan now in the top bar; each scan is listed here.
          </p>
        ) : (
          <ScansTable runs={runs} />
        )}
      </section>
    </div>
  );
}
