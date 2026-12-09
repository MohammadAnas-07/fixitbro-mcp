import { useEffect, useState } from 'react';
import { timeAgo } from '../lib/format';
import type { Connection } from '../hooks/useLiveEvents';
import type { LiveState } from '../state/live';
import { Button } from './Button';

const STALE_MS = 5 * 60_000;
const SLOW_SCAN_MS = 120_000;

function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      clearInterval(t);
    };
  }, [everyMs]);
  return now;
}

function Banner({ tone, children }: { tone: 'warn' | 'info'; children: React.ReactNode }) {
  return (
    <div
      role={tone === 'warn' ? 'alert' : 'status'}
      className={`flex flex-wrap items-center gap-2 border-b border-line px-4 py-2 text-sm ${tone === 'warn' ? 'bg-warn-bg' : 'bg-raised'}`}
    >
      {children}
    </div>
  );
}

/** Offline target, slow scan, stale results, stream lost (partial data), paused by the user. */
export function Banners({
  state,
  connection,
  onRescan,
  onReconnect,
  onResume,
  scanDisabled,
}: {
  state: LiveState;
  connection: Connection;
  onRescan: () => void;
  onReconnect: () => void;
  onResume: () => void;
  scanDisabled: boolean;
}) {
  const now = useNow(15_000);
  const last = state.runs[0];
  const running = state.scanning && last?.status === 'running';
  const slow = running && now - Date.parse(last.started_at) > SLOW_SCAN_MS;
  const finished = state.runs.find((r) => r.finished_at !== null);
  const stale =
    !state.scanning &&
    finished?.finished_at != null &&
    now - Date.parse(finished.finished_at) > STALE_MS;
  const host = (() => {
    try {
      return new URL(state.target_url).host;
    } catch {
      return state.target_url;
    }
  })();

  return (
    <>
      {state.live.offline && (
        <Banner tone="warn">
          <span>
            Your app at <strong>{host}</strong> is not responding. Start your dev server (for
            example <code className="font-mono">pnpm dev</code>), then retry.
          </span>
          <Button onClick={onRescan} disabled={scanDisabled}>
            Retry scan
          </Button>
        </Banner>
      )}
      {slow && (
        <Banner tone="warn">
          <span>Scan took too long. It is still running; you can retry when it ends.</span>
        </Banner>
      )}
      {connection === 'reconnecting' && (
        <Banner tone="info">
          <span>Connection lost. Showing the last loaded data.</span>
          <Button onClick={onReconnect}>Reconnect now</Button>
        </Banner>
      )}
      {connection === 'paused' && (
        <Banner tone="info">
          <span>Live updates paused. New results show when you resume.</span>
          <Button onClick={onResume}>Resume</Button>
        </Banner>
      )}
      {stale && (
        <Banner tone="info">
          <span>Showing results from {timeAgo(finished.finished_at, now)}.</span>
          <Button onClick={onRescan} disabled={scanDisabled}>
            Refresh results
          </Button>
        </Banner>
      )}
    </>
  );
}
