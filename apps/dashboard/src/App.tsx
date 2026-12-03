import { lazy, Suspense, useRef, useState, type ReactNode } from 'react';
import { Announcer } from './components/Announcer';
import { Banners } from './components/Banners';
import { CommandPalette, type Command } from './components/CommandPalette';
import { HelpDialog } from './components/HelpDialog';
import { ProgressBar } from './components/ProgressBar';
import { NAV, Sidebar } from './components/Sidebar';
import { ErrorState, FullScreenLoader, SkeletonRows, StateBox } from './components/States';
import { TopBar } from './components/TopBar';
import { useUi } from './hooks/context';
import { scanErrorText, useScan } from './hooks/useActions';
import { useDashboard } from './hooks/useDashboard';
import { useLiveEvents } from './hooks/useLiveEvents';
import { navigate, useRoute } from './hooks/useRoute';
import { useShortcuts } from './hooks/useShortcuts';
import { setTheme } from './hooks/useTheme';
import { useDelayedFlag } from './hooks/timing';
import { ApiError } from './lib/api';
import { SECTION_TYPES, SEVERITIES, type Section } from './lib/filters';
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
    return (
      <main className="min-h-dvh">
        <ErrorState
          title={timeout ? 'FixItBro took too long to answer' : 'Could not load FixItBro'}
          onRetry={() => void query.refetch()}
        >
          {timeout
            ? 'The server is busy or stopped. Retry in a moment.'
            : 'Check that your AI tool is still running FixItBro, then retry.'}
        </ErrorState>
      </main>
    );
  }
  return <Shell state={query.data} />;
}

function Shell({ state }: { state: LiveState }) {
  const route = useRoute();
  const { ui, dispatch } = useUi();
  const startId = useRef(state.last_event_id);
  const [attempt, setAttempt] = useState(0);
  const connection = useLiveEvents(startId.current, attempt);
  const scan = useScan();
  const scanDisabled = state.scanning || scan.pending || scan.wait > 0;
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
    { id: 'scan', label: 'Re-scan', run: scan.start, disabled: scanDisabled },
    ...NAV.map((n) => ({
      id: `go${n.path}`,
      label: `Go to ${n.label}`,
      run: () => {
        navigate(n.path);
      },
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
      id: 'clear',
      label: 'Clear all filters',
      run: () => {
        dispatch({ type: 'clearFilters' });
      },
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

  const openCounts: Record<string, number> = { '/issues': state.counts.open };

  return (
    <div className="flex min-h-dvh max-md:pb-16">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Sidebar route={route} openCounts={openCounts} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          state={state}
          connection={connection}
          scan={scan}
          onPalette={() => {
            dispatch({ type: 'dialog', dialog: 'palette' });
          }}
        />
        <ProgressBar progress={state.live.progress} />
        <Banners
          state={state}
          connection={connection}
          onRescan={scan.start}
          scanDisabled={scanDisabled}
          onReconnect={() => {
            setAttempt((a) => a + 1);
          }}
        />
        {scan.error !== null && (
          <p role="alert" className="border-b border-line bg-warn-bg px-4 py-2 text-sm">
            {scanErrorText(scan.error)}
          </p>
        )}
        <main id="main" tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
          <Suspense fallback={<SkeletonRows label="Loading page" />}>{page}</Suspense>
        </main>
      </div>
      <Announcer state={state} />
      {ui.dialog === 'palette' && <CommandPalette commands={commands} onClose={closeDialog} />}
      {ui.dialog === 'help' && <HelpDialog onClose={closeDialog} />}
    </div>
  );
}
