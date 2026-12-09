import type { PromptKind } from '@fixitbro/shared/wire';
import { useEffect, useState } from 'react';
import { Button } from '../components/Button';
import { DetailPanel } from '../components/DetailPanel';
import { Feed } from '../components/Feed';
import { FiltersBar } from '../components/FiltersBar';
import { PromptButton } from '../components/PromptButton';
import { Icon } from '../components/Icon';
import { NAV } from '../components/Sidebar';
import { StateBox } from '../components/States';
import { useUi } from '../hooks/context';
import { useLoadedDashboard } from '../hooks/useDashboard';
import {
  applyFilters,
  groupIssues,
  hasFilters,
  limitGroups,
  severityCounts,
  type Section,
} from '../lib/filters';
import { latestFixes } from '../lib/fixes';
import { timeAgo } from '../lib/format';

/**
 * "Get fix prompt" per page. Security covers dependencies; assets get performance and UI/UX. All
 * issues gets "Review design": a plan only, no code changes.
 */
const SECTION_PROMPTS: Record<Section, readonly (readonly [PromptKind, string])[]> = {
  all: [['system_design', 'Review design']],
  console: [['errors', 'Get fix prompt']],
  network: [['errors', 'Get fix prompt']],
  server: [['errors', 'Get fix prompt']],
  security: [['security', 'Get fix prompt']],
  seo: [['seo', 'Get fix prompt']],
  assets: [
    ['performance', 'Performance prompt'],
    ['ui_ux', 'UI/UX prompt'],
  ],
};

/** Rows rendered at first; "Show more" adds this many again (long lists stay fast). */
const PAGE = 50;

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
  const title = NAV.find(
    (n) => n.path === (section === 'all' ? '/issues' : `/issues/${section}`),
  )?.label;
  const [limit, setLimit] = useState(PAGE);
  const filterKey = JSON.stringify(filters);
  useEffect(() => {
    setLimit(PAGE);
  }, [filterKey]);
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
            <Icon name="close" />
            Clear all filters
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
          <Button variant="primary" onClick={onRescan} disabled={scanDisabled}>
            <Icon name="refresh" />
            Scan now
          </Button>
        }
      >
        Last scan: {timeAgo(lastRun?.finished_at)}.
      </StateBox>
    );
  } else {
    const more = visible.length - limit;
    body = (
      <>
        <Feed
          groups={limitGroups(groupIssues(visible, filters.sort), limit)}
          selectedId={ui.selectedId}
          fresh={state.live.fresh}
          fixes={latestFixes(state)}
          onToggle={(id) => {
            dispatch({ type: 'select', id: id === ui.selectedId ? null : id });
          }}
        />
        {more > 0 && (
          <div className="flex items-center gap-4 px-4 pb-6">
            <Button
              onClick={() => {
                setLimit((l) => l + PAGE);
              }}
            >
              Show {Math.min(more, PAGE)} more
            </Button>
            <span className="font-mono text-xs text-muted">
              {limit} of {visible.length} shown
            </span>
          </div>
        )}
      </>
    );
  }

  return (
    <div className={`grid min-h-0 flex-1 ${selected ? 'lg:grid-cols-feed-detail-wide' : ''}`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-6 max-sm:pt-4">
          <h1 className="font-display text-title">{title ?? 'Issues'}</h1>
          <div className="flex items-center gap-2">
            {SECTION_PROMPTS[section].map(([kind, label]) => (
              <PromptButton key={kind} kind={kind} label={label} />
            ))}
            <p className="font-mono text-xs text-muted" aria-hidden="true">
              {visible.length} shown
            </p>
          </div>
        </div>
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
