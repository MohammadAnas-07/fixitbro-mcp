import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiError } from '../lib/api';
import { applyEvent, type LiveState } from '../state/live';
import { useApi } from './context';
import { STATE_KEY } from './useDashboard';
import { useCountdown } from './timing';

/** Scan now: one at a time, no double submit, 429 becomes a countdown. */
export function useScan() {
  const api = useApi();
  const client = useQueryClient();
  const [retryAt, setRetryAt] = useState<number | null>(null);
  const wait = useCountdown(retryAt);
  const mutation = useMutation({
    mutationFn: () => api.scan(),
    // Accepted: mark it running now so the button stays disabled until scan.finished.
    onSuccess: () => {
      client.setQueryData<LiveState>(STATE_KEY, (old) =>
        old === undefined ? old : { ...old, scanning: true },
      );
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 429) {
        setRetryAt(Date.now() + (error.retryAfter ?? 10) * 1000);
      }
    },
  });
  return {
    start: () => {
      if (mutation.isPending || wait > 0) return;
      mutation.reset();
      mutation.mutate();
    },
    pending: mutation.isPending,
    wait,
    error: wait > 0 ? null : mutation.error,
  };
}

export function useIgnore() {
  const api = useApi();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ignored }: { id: string; ignored: boolean }) => api.ignore(id, ignored),
    onSuccess: (issue) => {
      client.setQueryData<LiveState>(STATE_KEY, (old) =>
        old === undefined ? old : applyEvent(old, { type: 'issue.updated', issue }),
      );
    },
  });
}

export function scanErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return 'A scan is already running.';
    if (error.status === 401) return 'Session expired. Reopen the dashboard from your AI tool.';
  }
  return 'Could not start the scan. Try again.';
}
