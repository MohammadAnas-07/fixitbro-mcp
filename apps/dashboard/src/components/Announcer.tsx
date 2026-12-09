import { useEffect, useRef, useState } from 'react';
import { SEVERITY_LABEL } from '../lib/format';
import type { LiveState } from '../state/live';

/** Scan state in words for screen readers: started, then how it ended. */
function scanText(state: LiveState): string {
  if (state.scanning) return 'Scan started.';
  const last = state.runs.find((r) => r.finished_at !== null);
  if (last === undefined) return '';
  if (last.status === 'failed') return 'Scan failed: your app is not responding.';
  const found = Object.values(last.summary.by_severity).reduce((a, b) => a + b, 0);
  return `Scan finished: ${String(found)} issues found.`;
}

/** Announces scan status, new issues and fix progress politely to screen readers. */
export function Announcer({ state, fixText }: { state: LiveState; fixText: string }) {
  const [text, setText] = useState('');
  // Only changes are announced: nothing is read out on page load.
  const [scan, setScan] = useState('');
  const scanning = useRef(state.scanning);
  const nextScan = scanText(state);
  useEffect(() => {
    if (scanning.current === state.scanning) return;
    scanning.current = state.scanning;
    setScan(nextScan);
  }, [state.scanning, nextScan]);
  const seen = useRef(state.live.fresh[0]);
  const newest = state.live.fresh[0];
  useEffect(() => {
    if (newest === undefined || newest === seen.current) return;
    seen.current = newest;
    const issue = state.issues.find((i) => i.id === newest);
    if (issue !== undefined) setText(`New ${SEVERITY_LABEL[issue.severity]} issue: ${issue.title}`);
  }, [newest, state.issues]);
  return (
    <>
      <div role="status" className="sr-only" data-testid="scan-announcer">
        {scan}
      </div>
      <div aria-live="polite" className="sr-only" data-testid="announcer">
        {text}
      </div>
      <div aria-live="polite" className="sr-only" data-testid="fix-announcer">
        {fixText}
      </div>
    </>
  );
}
