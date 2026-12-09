import type { Severity } from '@fixitbro/shared/wire';
import type { ReactNode } from 'react';
import { SeverityBadge } from '../components/Badges';
import { FixHistory } from '../components/fix/FixHistory';
import { PromptButton } from '../components/PromptButton';
import { Icon } from '../components/Icon';
import { useUi } from '../hooks/context';
import { useLoadedDashboard } from '../hooks/useDashboard';
import { fixErrorText, useUndo } from '../hooks/useFixes';
import { navigate } from '../hooks/useRoute';
import { useNow } from '../hooks/timing';
import { activity } from '../lib/activity';
import { SEVERITIES } from '../lib/filters';
import { groupFixHistory } from '../lib/fixes';
import { timeAgo, TYPE_LABEL, where } from '../lib/format';
import { fixFirst, healthLabel, scanStatus, scoreIssues } from '../lib/report';

function Section({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby={id}>
      <div className="flex min-h-11 items-center justify-between gap-4">
        <h2 id={id} className="label-mono">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function IssuesLink({ children }: { children: ReactNode }) {
  return (
    <a
      href="/issues"
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault();
        navigate('/issues');
      }}
      className="link inline-flex min-h-11 items-center text-sm"
    >
      {children}
    </a>
  );
}

export function OverviewPage() {
  const state = useLoadedDashboard();
  const { dispatch } = useUi();
  const undo = useUndo();
  const now = useNow(15_000);
  const status = scanStatus(state);
  const scanned = status === 'done';
  const score = scoreIssues(state.issues);
  const { grade, note } = healthLabel(status, score);
  const first = fixFirst(state.issues);
  const recent = activity(state);
  const history = groupFixHistory(state.fix_runs, state.fixes);
  const fixes = { runs: history.runs.slice(0, 2), single: history.single.slice(0, 3) };
  const open = (id: string) => {
    dispatch({ type: 'select', id });
    navigate('/issues');
  };
  const showSeverity = (severity: Severity) => {
    dispatch({ type: 'filter', patch: { severity } });
    navigate('/issues');
  };
  const titleOf = (id: string) => state.issues.find((i) => i.id === id)?.title ?? 'Issue';

  return (
    <div className="mx-auto flex w-full max-w-300 flex-col gap-6 p-6 max-sm:p-4">
      <h1 className="font-display text-title">Overview</h1>

      {/* One band, three chunks: score, open count, counts by severity. */}
      <div className="grid rounded-card border border-line bg-panel md:grid-cols-4">
        <section
          className="flex flex-col gap-2 border-line p-6 max-md:border-b md:border-r"
          aria-labelledby="health"
        >
          <h2 id="health" className="label-mono">
            Health score
          </h2>
          <p className="text-title font-medium tabular-nums" data-testid="health">
            {scanned ? score : '—'}
            {scanned && <span className="text-sm font-normal text-muted"> / 100</span>}
          </p>
          <p className="text-sm font-medium" data-testid="health-grade">
            {grade}
          </p>
          <p className="text-sm text-muted">{note}</p>
        </section>
        <section
          className="flex flex-col gap-2 border-line p-6 max-md:border-b md:border-r"
          aria-labelledby="open"
        >
          <h2 id="open" className="label-mono">
            Open issues
          </h2>
          <p className="text-title font-medium tabular-nums">{scanned ? state.counts.open : '—'}</p>
          <p className="text-sm text-muted">
            {scanned ? `${String(state.counts.by_status.ignored)} ignored` : 'No data yet'}
          </p>
        </section>
        <section className="flex flex-col gap-2 p-6 md:col-span-2" aria-labelledby="sev">
          <h2 id="sev" className="label-mono">
            By severity
          </h2>
          <ul className="grid grid-cols-sev-counts gap-x-6 gap-y-1">
            {SEVERITIES.slice(0, 4).map((s) => (
              <li
                key={s}
                className="col-span-2 grid grid-cols-subgrid"
                title={scanned ? undefined : 'Run a scan first'}
              >
                <button
                  type="button"
                  disabled={!scanned}
                  onClick={() => {
                    showSeverity(s);
                  }}
                  className="press col-span-2 grid min-h-11 grid-cols-subgrid items-center rounded-pill px-2 hover:bg-raised disabled:hover:bg-transparent"
                >
                  <span className="justify-self-start">
                    <SeverityBadge severity={s} />
                  </span>
                  <span className="text-right font-mono text-sm tabular-nums">
                    {scanned ? state.counts.by_severity[s] : '—'}
                    <span className="sr-only"> issues, show them</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-overview">
        <Section
          id="first"
          title="Fix these first"
          aside={
            scanned &&
            first.length > 0 && (
              <span className="flex items-center gap-2">
                <PromptButton
                  kind="top_issues"
                  findingIds={first.map((i) => i.id)}
                  label="Copy fix prompt"
                  title="Prompt for your AI tool to fix these findings, check them and report back"
                />
                <IssuesLink>All issues</IssuesLink>
              </span>
            )
          }
        >
          {!scanned ? (
            <p className="rounded-card border border-line bg-panel p-4 text-sm text-muted">
              {status === 'offline'
                ? 'The last scan could not reach your app. Start your dev server, then press Scan now.'
                : 'No scan yet. Press Scan now in the top bar to check your app.'}
            </p>
          ) : first.length === 0 ? (
            <p className="rounded-card border border-line bg-panel p-4 text-sm text-muted">
              Nothing to fix right now. <IssuesLink>All issues</IssuesLink>
            </p>
          ) : (
            <ol className="flex flex-col rounded-card border border-line bg-panel">
              {first.map((issue) => {
                const loc = where(issue);
                return (
                  <li key={issue.id} className="border-line not-last:border-b">
                    <button
                      type="button"
                      data-risk-row={issue.id}
                      onClick={() => {
                        open(issue.id);
                      }}
                      className="press flex min-h-11 w-full items-center gap-4 rounded-card px-4 py-2 text-left hover:bg-raised"
                    >
                      <span className="w-sev-badge shrink-0">
                        <SeverityBadge severity={issue.severity} />
                      </span>
                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="text-sm break-words" data-risk-title>
                          {issue.title}
                        </span>
                        <span className="font-mono text-xs break-all text-muted">
                          {TYPE_LABEL[issue.type]}
                          {loc !== null && ` · ${loc}`}
                          {issue.count > 1 && ` · seen ${String(issue.count)}×`}
                          {issue.fix_kind === 'autofix' && ' · auto-fix'}
                        </span>
                      </span>
                      <Icon name="chevron" className="size-4 text-icon" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </Section>

        <div className="flex min-w-0 flex-col gap-6">
          <Section id="activity" title="Activity">
            {recent.length === 0 ? (
              <p className="text-sm text-muted">
                Nothing yet. Scans, findings and fixes show here.
              </p>
            ) : (
              <ul className="flex flex-col gap-1" data-testid="activity">
                {recent.map((item) => (
                  <li key={item.id} className="flex items-baseline gap-4 text-sm">
                    <span className="w-16 shrink-0 font-mono text-xs text-muted tabular-nums">
                      {timeAgo(item.at, now)}
                    </span>
                    <span className="min-w-0 flex-1 break-words">{item.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section id="recent-fixes" title="Recent fixes">
            {fixes.runs.length === 0 && fixes.single.length === 0 ? (
              <p className="text-sm text-muted">
                No fixes yet. Open an issue and use Preview fix; every fix can be undone.
              </p>
            ) : (
              <FixHistory
                {...fixes}
                titleOf={titleOf}
                busy={state.fixing}
                pendingId={undo.isPending ? undo.variables : null}
                onUndo={(id) => {
                  undo.mutate(id);
                }}
              />
            )}
            {undo.error !== null && (
              <p role="alert" className="text-sm text-sev-critical">
                {fixErrorText(undo.error)}
              </p>
            )}
          </Section>
        </div>
      </div>
    </div>
  );
}
