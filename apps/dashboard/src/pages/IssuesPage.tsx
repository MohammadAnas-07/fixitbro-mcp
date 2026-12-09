import { useEffect } from 'react';
import { Button } from '../components/Button';
import { DetailPanel } from '../components/DetailPanel';
import { Feed } from '../components/Feed';
import { FiltersBar } from '../components/FiltersBar';
import { StateBox } from '../components/States';
import { useUi } from '../hooks/context';
import { useLoadedDashboard } from '../hooks/useDashboard';
import {
  applyFilters,
  groupIssues,
  hasFilters,
  severityCounts,
  type Section,
} from '../lib/filters';
import { latestFixes } from '../lib/fixes';
import { timeAgo } from '../lib/format';

export function IssuesPage({
  section,
  onRescan,
  scanDisabled,
}: {
  section: Section;
  onRescan: () => void;
  scanDisabled: boolean;
}) {
  const state = useLoadedDashboard();
  const { ui, dispatch } = useUi();
  useEffect(() => {
    dispatch({ type: 'filter', patch: { section } });
  }, [section, dispatch]);

  const filters = { ...ui.filters, section };
  const visible = applyFilters(state.issues, filters);
  const selected = state.issues.find((i) => i.id === ui.selectedId);
  const lastRun = state.runs.find((r) => r.finished_at !== null);
  const close = () => {
    const id = ui.selectedId;
    dispatch({ type: 'select', id: null });
    if (id !== null) document.querySelector<HTMLElement>(`[data-issue-row="${id}"]`)?.focus();
  };

  let body;
  if (state.runs.length === 0 && state.issues.length === 0) {
    body = (
      <StateBox
        icon="search"
        title={state.scanning ? 'First scan running…' : 'Run your first scan'}
        action={
          <Button variant="primary" onClick={onRescan} disabled={scanDisabled}>
            Scan now
          </Button>
        }
      >
        FixItBro will check <span className="font-mono">{state.target_url}</span> for console,
        network, security, SEO and asset problems. Issues stream in here as they are found.
      </StateBox>
    );
  } else if (visible.length === 0 && hasFilters(filters)) {
    body = (
      <StateBox
        icon="search"
        title="No issues match these filters"
        action={
          <Button
            onClick={() => {
              dispatch({ type: 'clearFilters' });
            }}
          >
            Clear filters
          </Button>
        }
      >
        Try a wider search or clear the filters.
      </StateBox>
    );
  } else if (visible.length === 0) {
    body = (
      <StateBox
        icon="check"
        role="status"
        title="No issues found"
        action={
          <Button onClick={onRescan} disabled={scanDisabled}>
            Re-scan
          </Button>
        }
      >
        Last scan: {timeAgo(lastRun?.finished_at)}.
      </StateBox>
    );
  } else {
    body = (
      <Feed
        groups={groupIssues(visible, filters.sort)}
        selectedId={ui.selectedId}
        fresh={state.live.fresh}
        fixes={latestFixes(state)}
        onToggle={(id) => {
          dispatch({ type: 'select', id: id === ui.selectedId ? null : id });
        }}
      />
    );
  }

  return (
    <div
      className={`grid min-h-0 flex-1 ${selected ? 'md:grid-cols-feed-detail lg:grid-cols-feed-detail-wide' : ''}`}
    >
      <div className="min-w-0">
        <FiltersBar counts={severityCounts(state.issues, filters)} />
        <p className="sr-only" role="status">
          {visible.length} issues shown
        </p>
        {state.live.fixFailure !== null && (
          <div
            role="alert"
            data-testid="fix-failed"
            className="mx-4 mt-4 rounded-card border border-sev-critical bg-warn-bg px-4 py-2 text-sm"
          >
            <strong>Fix failed</strong>
            {(() => {
              const id = state.live.fixFailure.issue_id;
              const issue = id === null ? undefined : state.issues.find((i) => i.id === id);
              return issue === undefined ? ' (fix all)' : `: ${issue.title}`;
            })()}
            . {state.live.fixFailure.reason}{' '}
            {state.live.fixFailure.issue_id === null
              ? 'Fixes applied before the error stay; undo the run from History if needed.'
              : 'Nothing was changed.'}
          </div>
        )}
        {body}
      </div>
      {selected && <DetailPanel issue={selected} onClose={close} />}
    </div>
  );
}
