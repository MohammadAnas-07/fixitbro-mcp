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
    <div className="flex max-w-5xl flex-col gap-6 p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h1 className="font-display text-title">Overview</h1>
        <p className="font-mono text-xs text-muted">
          Last scan {timeAgo(lastRun?.finished_at)}
          {state.scanning ? ' · scanning now' : ''}
        </p>
      </div>
      <div className="grid rounded-card border border-line bg-panel md:grid-cols-4">
        <section
          className="flex flex-col gap-2 border-line p-6 max-md:border-b md:border-r"
          aria-labelledby="health"
        >
          <h2 id="health" className="label-mono">
            Health score
          </h2>
          <p className="font-display text-score" data-testid="health">
            {score}
            <span className="font-sans text-base text-muted"> / 100</span>
          </p>
          <p className="text-sm text-muted">{grade}</p>
        </section>
        <section
          className="flex flex-col gap-2 border-line p-6 max-md:border-b md:border-r"
          aria-labelledby="open"
        >
          <h2 id="open" className="label-mono">
            Open issues
          </h2>
          <p className="text-xl font-medium tabular-nums">{state.counts.open}</p>
          <p className="text-sm text-muted">{state.counts.by_status.ignored} ignored</p>
        </section>
        <section className="flex flex-col gap-3 p-6 md:col-span-2" aria-labelledby="sev">
          <h2 id="sev" className="label-mono">
            By severity
          </h2>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {SEVERITIES.map((s) => (
              <li key={s} className="flex items-center justify-between gap-2">
                <SeverityBadge severity={s} />
                <span className="font-mono text-sm tabular-nums">
                  {state.counts.by_severity[s]}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section className="flex flex-col gap-3" aria-labelledby="risk">
        <h2 id="risk" className="label-mono">
          Production risk
        </h2>
        {risks.length === 0 ? (
          <p className="text-sm text-muted">No leaks, broken assets or indexing blockers found.</p>
        ) : (
          <ul className="flex flex-col rounded-card border border-line bg-panel">
            {risks.map((issue) => (
              <li
                key={issue.id}
                className="flex flex-wrap items-center gap-3 border-line px-4 py-2 not-last:border-b"
              >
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
