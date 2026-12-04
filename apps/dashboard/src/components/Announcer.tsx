import { useEffect, useRef, useState } from 'react';
import { SEVERITY_LABEL } from '../lib/format';
import type { LiveState } from '../state/live';

/** Announces new issues and fix progress politely to screen readers. */
export function Announcer({ state, fixText }: { state: LiveState; fixText: string }) {
  const [text, setText] = useState('');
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
      <div aria-live="polite" className="sr-only" data-testid="announcer">
        {text}
      </div>
      <div aria-live="polite" className="sr-only" data-testid="fix-announcer">
        {fixText}
      </div>
    </>
  );
}
