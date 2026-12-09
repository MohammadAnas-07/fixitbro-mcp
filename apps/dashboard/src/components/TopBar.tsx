import { useTheme } from '../hooks/useTheme';
import type { Connection } from '../hooks/useLiveEvents';
import type { LiveState } from '../state/live';
import { Button } from './Button';
import { Icon } from './Icon';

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

export interface FixAllControl {
  open: () => void;
  loading: boolean;
  disabled: boolean;
  /** Filled only when nothing else on screen is the main action (one filled button per screen). */
  primary: boolean;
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
  fixAll,
  data,
  onPalette,
}: {
  state: LiveState;
  connection: Connection;
  scan: ScanControl;
  fixAll: FixAllControl;
  data: DataControl;
  onPalette: () => void;
}) {
  const { theme, toggle } = useTheme();
  const status = statusOf(state, connection);
  const tool = state.live.tool;
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-line bg-bg px-4 py-2">
      <div className="flex min-w-0 flex-1 basis-40 items-center gap-3">
        <span className="inline-flex shrink-0 items-center gap-2 text-sm" data-testid="connection">
          <span className={`size-2.5 rounded-pill ${status.dot}`} aria-hidden="true" />
          {status.text}
        </span>
        <span className="truncate font-mono text-xs text-muted" title={state.target_url}>
          {state.target_url}
        </span>
        {tool !== null && (
          <span className="hidden truncate font-mono text-xs text-muted lg:inline">
            AI: {tool.tool} {tool.status === 'started' ? 'running' : tool.status}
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
          variant={fixAll.primary ? 'primary' : 'secondary'}
          onClick={fixAll.open}
          loading={fixAll.loading}
          disabled={fixAll.disabled}
        >
          <Icon name="wrench" />
          {state.fixing ? 'Fixing' : 'Fix all'}
        </Button>
        <Button
          className="w-32"
          onClick={scan.start}
          loading={scan.pending}
          disabled={state.scanning || scan.wait > 0}
        >
          <Icon name="refresh" />
          {state.scanning ? 'Scanning' : 'Re-scan'}
        </Button>
        <Button
          variant="ghost"
          onClick={data.togglePause}
          aria-pressed={data.paused}
          aria-label={data.paused ? 'Resume live updates' : 'Pause live updates'}
          title={data.paused ? 'Resume live updates' : 'Pause live updates'}
        >
          <Icon name={data.paused ? 'play' : 'pause'} />
        </Button>
        <Button
          variant="ghost"
          onClick={data.refresh}
          loading={data.refreshing}
          aria-label="Refresh data"
          title="Refresh data"
        >
          <Icon name="sync" />
        </Button>
        <Button variant="ghost" onClick={onPalette} aria-label="Open command palette, Ctrl K">
          <Icon name="command" />
          <kbd className="hidden font-mono text-xs sm:inline">Ctrl K</kbd>
        </Button>
        <Button
          variant="ghost"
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
