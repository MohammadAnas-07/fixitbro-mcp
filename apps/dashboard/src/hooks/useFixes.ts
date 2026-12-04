import type { FixAllPreview, FixPlanView } from '@fixitbro/shared/wire';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/api';
import { activeRun, announceFix, newUndoOffer, runLine, type UndoOffer } from '../lib/fixes';
import type { LiveState } from '../state/live';
import { useApi } from './context';

/** How long the Undo toast stays. */
export const UNDO_TOAST_MS = 10_000;

/**
 * Dry run (plan + diff, no write), then apply that stored plan. Retry = plan again.
 * Mount per issue (key by issue id) so a plan never leaks to another issue.
 */
export function useFixIssue(issueId: string) {
  const api = useApi();
  const [plan, setPlan] = useState<FixPlanView | null>(null);
  const dryRun = useMutation({
    mutationFn: () => api.dryRun(issueId),
    onSuccess: setPlan,
  });
  const apply = useMutation({
    mutationFn: (planId: string) => api.fix(issueId, planId),
    onSuccess: () => {
      setPlan(null);
    },
  });
  return {
    plan,
    preview: () => {
      apply.reset();
      dryRun.mutate();
    },
    apply: () => {
      if (plan !== null) apply.mutate(plan.planId);
    },
    cancel: () => {
      setPlan(null);
    },
    planning: dryRun.isPending,
    applying: apply.isPending,
    error: dryRun.error ?? apply.error,
  };
}

/** Fix all: preview for the confirm dialog, then apply everything in one run. */
export function useFixAll() {
  const api = useApi();
  const [preview, setPreview] = useState<FixAllPreview | null>(null);
  const load = useMutation({ mutationFn: () => api.fixAllPreview(), onSuccess: setPreview });
  const run = useMutation({
    mutationFn: () => api.fixAll(),
    onSuccess: () => {
      setPreview(null);
    },
  });
  return {
    preview,
    open: () => {
      run.reset();
      load.mutate();
    },
    confirm: () => {
      run.mutate();
    },
    close: () => {
      setPreview(null);
      load.reset();
    },
    loading: load.isPending,
    starting: run.isPending,
    error: load.error ?? run.error,
  };
}

export function useUndo() {
  const api = useApi();
  return useMutation({ mutationFn: (id: string) => api.undo(id) });
}

/** Shows an Undo offer for UNDO_TOAST_MS after a fix or fix_all finishes. */
export function useUndoToast(state: LiveState) {
  const prev = useRef({ fixes: state.fixes, fix_runs: state.fix_runs });
  const [offer, setOffer] = useState<UndoOffer | null>(null);
  useEffect(() => {
    const next = { fixes: state.fixes, fix_runs: state.fix_runs };
    const found = newUndoOffer(prev.current, next);
    prev.current = next;
    if (found !== null) setOffer(found);
  }, [state.fixes, state.fix_runs]);
  useEffect(() => {
    if (offer === null) return;
    const t = setTimeout(() => {
      setOffer(null);
    }, UNDO_TOAST_MS);
    return () => {
      clearTimeout(t);
    };
  }, [offer]);
  return {
    offer,
    dismiss: () => {
      setOffer(null);
    },
  };
}

/** Short, user-facing text for a failed fix request. Refusal reasons come from the server. */
export function fixErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return 'Session expired. Reopen the dashboard from your AI tool.';
    if (error.status === 429) return 'Too many requests. Wait a few seconds.';
    if (error.detail !== null) return error.detail;
  }
  return 'The fix request failed. Try again.';
}

/** Screen-reader text for the newest fix change (step, status, reason) and fix_all progress. */
export function useFixAnnouncement(state: LiveState): string {
  const [text, setText] = useState('');
  const last = useRef<string | null>(null);
  const newest = state.fixes[0];
  const run = activeRun(state);
  useEffect(() => {
    if (newest === undefined) return;
    const key = `${newest.id}|${newest.status}|${newest.step ?? ''}`;
    if (key === last.current) return;
    const first = last.current === null;
    last.current = key;
    if (first) return; // Do not announce what was already there on load.
    const title = state.issues.find((i) => i.id === newest.issue_id)?.title ?? 'Issue';
    const progress = run === null ? '' : ` (${runLine(run)})`;
    setText(`${announceFix(newest, title)}${progress}`);
  }, [newest, run, state.issues]);
  return text;
}
