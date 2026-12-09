import { useEffect, useRef, useState } from 'react';
import { SEVERITY_LABEL } from '../lib/format';
import type { Run } from '@fixitbro/shared/wire';
import type { LiveState } from '../state/live';

/** How a scan ended, in one line: every issue the run saw counts, new or already stored. */
function finishedText(run: Run): string {
  if (run.status === 'failed') return 'Scan failed: your app is not responding.';
  if (run.status === 'cancelled') return 'Scan cancelled.';
  const { by_severity } = run.summary;
  const total = Object.values(by_severity).reduce((a, b) => a + b, 0);
  return `Scan finished: ${String(total)} ${total === 1 ? 'issue' : 'issues'}, ${String(by_severity.critical)} critical`;
}

/** Announces scan status, new issues and fix progress politely to screen readers. */
export function Announcer({ state, fixText }: { state: LiveState; fixText: string }) {
  const [text, setText] = useState('');
  // Only changes are announced: nothing is read out on page load. Each line gets its own key, so a
  // scan that ends with the same line as the last one is still a new node and is read again.
  const [scan, setScan] = useState<{ key: string; text: string } | null>(null);
  const scanning = useRef(state.scanning);
  useEffect(() => {
    if (scanning.current === state.scanning) return;
    scanning.current = state.scanning;
    if (state.scanning) setScan({ key: `started-${String(Date.now())}`, text: 'Scan started.' });
  }, [state.scanning]);
  // Keyed on the finished run, not on `scanning`: started and finished can land in one render.
  const finished = state.runs.find((r) => r.finished_at !== null);
  const lastFinished = useRef(finished?.id);
  useEffect(() => {
    if (finished === undefined || finished.id === lastFinished.current) return;
    lastFinished.current = finished.id;
    setScan({ key: finished.id, text: finishedText(finished) });
  }, [finished]);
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
        {scan !== null && <span key={scan.key}>{scan.text}</span>}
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
