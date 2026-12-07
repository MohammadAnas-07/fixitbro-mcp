import { SeverityBadge } from '../components/Badges';
import { Icon } from '../components/Icon';
import { useUi } from '../hooks/context';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { navigate } from '../hooks/useRoute';
import { SEVERITIES } from '../lib/filters';
import { timeAgo, where } from '../lib/format';
import { productionRisks, scoreIssues, scanStatus } from '../lib/report';

export function OverviewPage() {
  const state = useLoadedDashboard();
  const { dispatch } = useUi();
  const status = scanStatus(state);
  const scanned = status === 'done';
  const score = scoreIssues(state.issues);
  const risks = productionRisks(state.issues);
  const lastRun = state.runs.find((r) => r.finished_at !== null);
  const open = (id: string) => {
    dispatch({ type: 'select', id });
    navigate('/issues');
  };
  const grade = !scanned
    ? 'No data'
    : score >= 90
      ? 'Healthy'
      : score >= 60
        ? 'Needs attention'
        : 'At risk';

  return (
    <div className="mx-auto flex w-full max-w-300 flex-col gap-6 p-6">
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
            {scanned ? score : '—'}
            {scanned && <span className="font-sans text-base text-muted"> / 100</span>}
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
          <p className="text-xl font-medium tabular-nums">{scanned ? state.counts.open : '—'}</p>
          <p className="text-sm text-muted">
            {scanned ? state.counts.by_status.ignored : '—'} ignored
          </p>
        </section>
        <section className="flex flex-col gap-3 p-6 md:col-span-2" aria-labelledby="sev">
          <h2 id="sev" className="label-mono">
            By severity
          </h2>
          <ul className="grid grid-cols-sev-counts gap-x-6 gap-y-3">
            {SEVERITIES.map((s) => (
              <li key={s} className="col-span-2 grid grid-cols-subgrid items-center">
                <span>
                  <SeverityBadge severity={s} />
                </span>
                <span className="text-right font-mono text-sm tabular-nums">
                  {scanned ? state.counts.by_severity[s] : '—'}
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
        {!scanned ? (
          <p className="text-sm text-muted">
            {status === 'offline' ? 'Could not scan: target offline' : 'Not scanned yet'}
          </p>
        ) : risks.length === 0 ? (
          <p className="text-sm text-muted">
            No production risks found.{' '}
            <a
              href="/issues"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                e.preventDefault();
                navigate('/issues');
              }}
              className="text-fg underline"
            >
              All issues
            </a>
          </p>
        ) : (
          <ul className="flex flex-col rounded-card border border-line bg-panel">
            {risks.map((issue) => {
              const loc = where(issue);
              return (
                <li key={issue.id} className="border-line not-last:border-b">
                  <button
                    type="button"
                    data-risk-row={issue.id}
                    onClick={() => {
                      open(issue.id);
                    }}
                    className="press flex min-h-11 w-full items-center gap-3 rounded-card px-4 py-3 text-left hover:bg-raised"
                  >
                    <span className="w-sev-badge shrink-0">
                      <SeverityBadge severity={issue.severity} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="text-sm break-words" data-risk-title>
                        {issue.title}
                      </span>
                      {loc !== null && (
                        <span className="font-mono text-xs break-all text-muted">{loc}</span>
                      )}
                    </span>
                    <Icon name="chevron" className="size-4 text-icon" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
