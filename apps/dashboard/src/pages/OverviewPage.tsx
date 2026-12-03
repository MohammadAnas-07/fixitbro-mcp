import { SeverityBadge } from '../components/Badges';
import { Button } from '../components/Button';
import { useUi } from '../hooks/context';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { navigate } from '../hooks/useRoute';
import { SEVERITIES } from '../lib/filters';
import { timeAgo, where } from '../lib/format';
import { healthScore, productionRisks } from '../lib/report';

export function OverviewPage() {
  const state = useLoadedDashboard();
  const { dispatch } = useUi();
  const score = healthScore(state.counts);
  const risks = productionRisks(state.issues).slice(0, 8);
  const lastRun = state.runs.find((r) => r.finished_at !== null);
  const open = (id: string) => {
    dispatch({ type: 'select', id });
    navigate('/issues');
  };
  const grade = score >= 90 ? 'Healthy' : score >= 60 ? 'Needs attention' : 'At risk';

  return (
    <div className="flex flex-col gap-4 p-4">
      <h1 className="text-xl font-semibold">Overview</h1>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <section className="rounded-lg border border-line bg-panel p-4" aria-labelledby="health">
          <h2 id="health" className="text-xs font-semibold uppercase tracking-wide text-muted">
            Health score
          </h2>
          <p className="mt-1 text-3xl font-bold" data-testid="health">
            {score}
            <span className="text-base font-normal text-muted"> / 100</span>
          </p>
          <p className="text-sm text-muted">{grade}</p>
        </section>
        <section className="rounded-lg border border-line bg-panel p-4" aria-labelledby="open">
          <h2 id="open" className="text-xs font-semibold uppercase tracking-wide text-muted">
            Open issues
          </h2>
          <p className="mt-1 text-3xl font-bold">{state.counts.open}</p>
          <p className="text-sm text-muted">{state.counts.by_status.ignored} ignored</p>
        </section>
        <section
          className="rounded-lg border border-line bg-panel p-4 sm:col-span-2"
          aria-labelledby="sev"
        >
          <h2 id="sev" className="text-xs font-semibold uppercase tracking-wide text-muted">
            By severity
          </h2>
          <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
            {SEVERITIES.map((s) => (
              <li key={s} className="flex flex-col">
                <SeverityBadge severity={s} />
                <span className="text-xl font-semibold">{state.counts.by_severity[s]}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <p className="text-sm text-muted">
        Last scan: {timeAgo(lastRun?.finished_at)}
        {state.scanning ? ' · scanning now' : ''}
      </p>
      <section className="rounded-lg border border-line bg-panel p-4" aria-labelledby="risk">
        <h2 id="risk" className="mb-2 text-base font-semibold">
          Production risk
        </h2>
        {risks.length === 0 ? (
          <p className="text-sm text-muted">No leaks, broken assets or indexing blockers found.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {risks.map((issue) => (
              <li key={issue.id} className="flex flex-wrap items-center gap-3">
                <SeverityBadge severity={issue.severity} />
                <span className="min-w-0 flex-1 text-sm break-words">
                  {issue.title}{' '}
                  <span className="font-mono text-xs text-muted">
                    {where(issue.file, issue.line)}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  onClick={() => {
                    open(issue.id);
                  }}
                >
                  View details<span className="sr-only">: {issue.title}</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
