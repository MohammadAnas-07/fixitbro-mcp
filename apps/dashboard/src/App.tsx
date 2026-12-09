import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import { Announcer } from './components/Announcer';
import { Banners } from './components/Banners';
import { CommandPalette, type Command } from './components/CommandPalette';
import { HelpDialog } from './components/HelpDialog';
import { FixAllDialog } from './components/fix/FixAllDialog';
import { FixRunProgress } from './components/fix/FixRunProgress';
import { UndoToast } from './components/fix/UndoToast';
import { ProgressBar } from './components/ProgressBar';
import { NAV, Sidebar } from './components/Sidebar';
import { FullScreenLoader, LoadError, SkeletonRows, StateBox } from './components/States';
import { TopBar } from './components/TopBar';
import { useUi } from './hooks/context';
import { scanErrorText, useScan } from './hooks/useActions';
import { useDashboard } from './hooks/useDashboard';
import {
  fixErrorText,
  useFixAll,
  useFixAnnouncement,
  useUndo,
  useUndoToast,
} from './hooks/useFixes';
import { useLiveEvents } from './hooks/useLiveEvents';
import { navigate, useRoute } from './hooks/useRoute';
import { useShortcuts } from './hooks/useShortcuts';
import { useTopbarHeight } from './hooks/useTopbarHeight';
import { setTheme } from './hooks/useTheme';
import { useDelayedFlag } from './hooks/timing';
import { ApiError } from './lib/api';
import {
  applyFilters,
  EMPTY_FILTERS,
  hasFilters,
  SECTION_TYPES,
  SEVERITIES,
  type Section,
} from './lib/filters';
import { activeRun } from './lib/fixes';
import { SEVERITY_LABEL } from './lib/format';
import type { LiveState } from './state/live';
import { nextIndex } from './state/ui';

const OverviewPage = lazy(() =>
  import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);
const IssuesPage = lazy(() =>
  import('./pages/IssuesPage').then((m) => ({ default: m.IssuesPage })),
);
const HistoryPage = lazy(() =>
  import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);

const SECTIONS = new Set<string>(Object.keys(SECTION_TYPES));

function sectionOf(route: string): Section | null {
  if (route === '/issues') return 'all';
  const m = /^\/issues\/([a-z]+)$/.exec(route);
  return m?.[1] !== undefined && SECTIONS.has(m[1]) ? (m[1] as Section) : null;
}

/** Shown when the page was opened without a valid token, or the session ended. */
export function NoSession({ expired = false }: { expired?: boolean }) {
  return (
    <main className="min-h-dvh">
      <StateBox
        icon="shield"
        title={expired ? 'Session ended' : 'Open the dashboard from your AI tool'}
      >
        <p>
          {expired
            ? 'FixItBro restarted or the link is no longer valid.'
            : 'For safety this page needs the one-time link FixItBro gives you.'}{' '}
          Ask your AI tool to call <code className="font-mono">get_dashboard_url</code> and open the
          link it returns.
        </p>
      </StateBox>
    </main>
  );
}

export function App() {
  const query = useDashboard();
  const showLoader = useDelayedFlag(query.isPending);
  if (query.isPending) return showLoader ? <FullScreenLoader /> : null;
  if (query.isError) {
    const err = query.error;
    if (err instanceof ApiError && err.status === 401) return <NoSession expired />;
    const timeout = err instanceof DOMException && err.name === 'TimeoutError';
    return <LoadError timeout={timeout} onRetry={() => void query.refetch()} />;
  }
  return <Shell state={query.data} />;
}

function Shell({ state }: { state: LiveState }) {
  const route = useRoute();
  const { ui, dispatch } = useUi();
  const startId = useRef(state.last_event_id);
  const [attempt, setAttempt] = useState(0);
  const [paused, setPaused] = useState(false);
  const pinned = useRef<HTMLDivElement>(null);
  useTopbarHeight(pinned);
  const connection = useLiveEvents(startId.current, attempt, paused);
  const query = useDashboard();
  const togglePause = () => {
    setPaused((p) => !p);
  };
  const refresh = () => {
    void query.refetch();
  };
  const scan = useScan();
  const scanDisabled = state.scanning || scan.pending || scan.wait > 0;
  const fixAll = useFixAll();
  const undo = useUndo();
  const toast = useUndoToast(state);
  const fixText = useFixAnnouncement(state);
  const fixAllBlocked = state.scanning
    ? 'Wait for the scan to finish'
    : state.fixing
      ? 'A fix is running'
      : state.counts.open === 0
        ? 'No open issues to fix'
        : null;
  const closeDialog = () => {
    dispatch({ type: 'dialog', dialog: null });
  };

  useShortcuts(
    {
      palette: () => {
        dispatch({ type: 'dialog', dialog: 'palette' });
      },
      help: () => {
        dispatch({ type: 'dialog', dialog: 'help' });
      },
      rescan: scan.start,
      move: (delta) => {
        // Moves focus only; Enter opens the focused row.
        const rows = [...document.querySelectorAll<HTMLElement>('[data-issue-row]')];
        const active = document.activeElement;
        const at = rows.findIndex((r) => r === active);
        rows[nextIndex(at, delta, rows.length)]?.focus();
      },
      escape: () => {
        if (ui.dialog !== null) closeDialog();
        else if (ui.selectedId !== null) {
          const id = ui.selectedId;
          dispatch({ type: 'select', id: null });
          document.querySelector<HTMLElement>(`[data-issue-row="${id}"]`)?.focus();
        }
      },
    },
    ui.dialog !== null,
  );

  if (connection === 'unauthorized') return <NoSession expired />;

  const section = sectionOf(route);
  let page: ReactNode;
  if (route === '/') page = <OverviewPage />;
  else if (section !== null)
    page = <IssuesPage section={section} onRescan={scan.start} scanDisabled={scanDisabled} />;
  else if (route === '/history') page = <HistoryPage />;
  else if (route === '/settings') page = <SettingsPage />;
  else page = <NotFoundPage />;

  const commands: Command[] = [
    { id: 'scan', label: 'Scan now', run: scan.start, disabled: scanDisabled },
    { id: 'fix-all', label: 'Fix all', run: fixAll.open, disabled: fixAllBlocked !== null },
    ...NAV.map((n) => ({
      id: `go${n.path}`,
      label: `Go to ${n.label}`,
      run: () => {
        navigate(n.path);
      },
      disabled: route === n.path,
    })),
    ...SEVERITIES.slice(0, 4).map((s) => ({
      id: `sev-${s}`,
      label: `Filter by severity: ${SEVERITY_LABEL[s]}`,
      run: () => {
        dispatch({ type: 'filter', patch: { severity: s } });
        if (section === null) navigate('/issues');
      },
    })),
    {
      id: 'pause',
      label: paused ? 'Resume live updates' : 'Pause live updates',
      run: togglePause,
    },
    { id: 'refresh', label: 'Refresh data', run: refresh },
    {
      id: 'clear',
      label: 'Clear all filters',
      run: () => {
        dispatch({ type: 'clearFilters' });
      },
      disabled: !hasFilters(ui.filters),
    },
    {
      id: 'theme',
      label: 'Toggle theme',
      run: () => {
        setTheme(document.documentElement.classList.contains('light') ? 'dark' : 'light');
      },
    },
    {
      id: 'help',
      label: 'Show keyboard shortcuts',
      run: () => {
        dispatch({ type: 'dialog', dialog: 'help' });
      },
    },
  ];

  // Open issues per sidebar section.
  const openCounts: Record<string, number> = Object.fromEntries(
    (['all', ...Object.keys(SECTION_TYPES)] as Section[]).map((s) => [
      s === 'all' ? '/issues' : `/issues/${s}`,
      applyFilters(state.issues, { ...EMPTY_FILTERS, section: s }).length,
    ]),
  );
  // One filled button per screen: the detail panel's fix action while it is open, the first-run
  // screen's Scan now before any scan; otherwise the top bar's Scan now.
  const detailOpen =
    route.startsWith('/issues') && state.issues.some((i) => i.id === ui.selectedId);
  const firstRun = section !== null && state.runs.length === 0 && state.issues.length === 0;

  return (
    <div className="flex min-h-dvh max-md:pb-bottom-nav">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Sidebar route={route} openCounts={openCounts} />
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Status stays in view while the page scrolls: connection, scan state, progress. */}
        <div ref={pinned} className="sticky top-0 z-20">
          <TopBar
            state={state}
            connection={connection}
            scan={scan}
            scanPrimary={!detailOpen && !firstRun}
            fixAll={{ open: fixAll.open, loading: fixAll.loading, blocked: fixAllBlocked }}
            data={{ refresh, refreshing: query.isRefetching, paused, togglePause }}
            onPalette={() => {
              dispatch({ type: 'dialog', dialog: 'palette' });
            }}
            onHelp={() => {
              dispatch({ type: 'dialog', dialog: 'help' });
            }}
          />
          <ProgressBar progress={state.live.progress} />
          <FixRunProgress run={activeRun(state)} />
        </div>
        <Banners
          state={state}
          connection={connection}
          onRescan={scan.start}
          scanDisabled={scanDisabled}
          onReconnect={() => {
            setAttempt((a) => a + 1);
          }}
          onResume={togglePause}
        />
        {fixAll.error !== null && fixAll.preview === null && (
          <p role="alert" className="border-b border-line bg-warn-bg px-4 py-2 text-sm">
            {fixErrorText(fixAll.error)}
          </p>
        )}
        {scan.error !== null && (
          <p role="alert" className="border-b border-line bg-warn-bg px-4 py-2 text-sm">
            {scanErrorText(scan.error)}
          </p>
        )}
        <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
          <Suspense fallback={<SkeletonRows label="Loading page" />}>{page}</Suspense>
        </main>
      </div>
      <Announcer state={state} fixText={fixText} />
      {fixAll.preview !== null && (
        <FixAllDialog
          preview={fixAll.preview}
          starting={fixAll.starting}
          error={fixAll.error === null ? null : fixErrorText(fixAll.error)}
          onConfirm={fixAll.confirm}
          onClose={fixAll.close}
        />
      )}
      {toast.offer !== null && (
        <UndoToast
          offer={toast.offer}
          pending={undo.isPending}
          error={undo.error === null ? null : fixErrorText(undo.error)}
          onUndo={() => {
            const id = toast.offer?.id;
            if (id !== undefined) undo.mutate(id, { onSuccess: toast.dismiss });
          }}
          onDismiss={toast.dismiss}
        />
      )}
      {ui.dialog === 'palette' && <CommandPalette commands={commands} onClose={closeDialog} />}
      {ui.dialog === 'help' && <HelpDialog onClose={closeDialog} />}
    </div>
  );
}
