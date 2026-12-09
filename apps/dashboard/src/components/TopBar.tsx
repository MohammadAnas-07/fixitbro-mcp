import { useNow } from '../hooks/timing';
import { useTheme } from '../hooks/useTheme';
import type { Connection } from '../hooks/useLiveEvents';
import { timeAgo } from '../lib/format';
import type { LiveState } from '../state/live';
import { Button } from './Button';
import { Icon } from './Icon';
import { Menu } from './Menu';

export interface ScanControl {
  start: () => void;
  pending: boolean;
  wait: number;
}

function statusOf(state: LiveState, connection: Connection) {
  if (connection === 'paused') return { dot: 'bg-icon', text: 'Paused' };
  if (connection === 'reconnecting' || connection === 'connecting')
    return { dot: 'bg-sev-medium', text: 'Reconnecting…' };
  if (state.live.offline) return { dot: 'bg-sev-critical', text: 'Target offline' };
  if (state.scanning) return { dot: 'bg-accent pulse-dot', text: 'Scanning' };
  return { dot: 'bg-ok', text: 'Live' };
}

/** Scan state in words: progress while a scan runs, else when the last one finished. */
function scanLine(state: LiveState, now: number): string {
  const p = state.live.progress;
  if (state.scanning)
    return p !== null && p.total > 0
      ? `Scanning ${String(p.done)} of ${String(p.total)}`
      : 'Scan starting';
  const last = state.runs.find((r) => r.finished_at !== null);
  return last === undefined ? 'No scan yet' : `Last scan ${timeAgo(last.finished_at, now)}`;
}

export interface FixAllControl {
  open: () => void;
  loading: boolean;
  /** Why Fix all cannot run now, or null when it can. */
  blocked: string | null;
}

export interface DataControl {
  refresh: () => void;
  refreshing: boolean;
  paused: boolean;
  togglePause: () => void;
}

export function TopBar({
  state,
  connection,
  scan,
  scanPrimary,
  fixAll,
  data,
  onPalette,
  onHelp,
}: {
  state: LiveState;
  connection: Connection;
  scan: ScanControl;
  /** Filled only when the page shows no main action of its own (one filled button per screen). */
  scanPrimary: boolean;
  fixAll: FixAllControl;
  data: DataControl;
  onPalette: () => void;
  onHelp: () => void;
}) {
  const { theme, toggle } = useTheme();
  const now = useNow(15_000);
  const status = statusOf(state, connection);
  const scanBlocked = state.scanning
    ? 'A scan is already running'
    : scan.wait > 0
      ? `Wait ${String(scan.wait)} s before the next scan`
      : null;
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-bg px-4 py-2">
      <div className="flex min-w-0 flex-1 basis-64 items-center gap-4">
        <span
          className="inline-flex shrink-0 items-center gap-2 text-sm font-medium"
          data-testid="connection"
        >
          <span className={`size-2 rounded-pill ${status.dot}`} aria-hidden="true" />
          {status.text}
        </span>
        <span className="min-w-0 truncate font-mono text-xs text-muted" title={state.target_url}>
          {state.target_url}
        </span>
        <span
          className="shrink-0 font-mono text-xs whitespace-nowrap text-muted"
          data-testid="scan-state"
        >
          {scanLine(state, now)}
        </span>
        {data.refreshing && (
          <span role="status" className="shrink-0 font-mono text-xs text-muted">
            Refreshing…
          </span>
        )}
      </div>
      <div className="flex items-center gap-2">
        {scan.wait > 0 && (
          <span className="font-mono text-xs text-muted" role="status">
            Wait {scan.wait} s
          </span>
        )}
        <Button
          onClick={fixAll.open}
          loading={fixAll.loading}
          disabled={fixAll.blocked !== null}
          disabledReason={fixAll.blocked}
        >
          <Icon name="wrench" />
          {/* Icon only on phones so the bar fits a phone; the name stays for screen readers. */}
          <span className="max-sm:sr-only">{state.fixing ? 'Fixing' : 'Fix all'}</span>
        </Button>
        <Button
          variant={scanPrimary ? 'primary' : 'secondary'}
          className="sm:w-32"
          onClick={scan.start}
          loading={scan.pending}
          disabled={scanBlocked !== null}
          disabledReason={scanBlocked}
        >
          <Icon name="refresh" />
          {state.scanning ? 'Scanning' : 'Scan now'}
        </Button>
        <Menu
          label="More"
          side="bottom"
          align="end"
          variant="ghost"
          items={[
            {
              id: 'pause',
              label: (
                <>
                  <Icon name={data.paused ? 'play' : 'pause'} />
                  {data.paused ? 'Resume live updates' : 'Pause live updates'}
                </>
              ),
              onSelect: data.togglePause,
            },
            {
              id: 'refresh',
              label: (
                <>
                  <Icon name="sync" />
                  Refresh data
                </>
              ),
              disabled: data.refreshing,
              onSelect: data.refresh,
            },
            {
              id: 'help',
              label: (
                <>
                  <Icon name="command" />
                  Keyboard shortcuts
                </>
              ),
              onSelect: onHelp,
            },
          ]}
        />
        <Button
          variant="ghost"
          className="max-sm:hidden"
          onClick={onPalette}
          aria-label="Open command palette, Ctrl K"
        >
          <Icon name="command" />
          <kbd className="font-mono text-xs max-xl:hidden">Ctrl K</kbd>
        </Button>
        {/* On phones the theme lives in Settings (and the palette), so the bar fits. */}
        <Button
          variant="ghost"
          className="max-sm:hidden"
          onClick={toggle}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </Button>
      </div>
    </header>
  );
}
