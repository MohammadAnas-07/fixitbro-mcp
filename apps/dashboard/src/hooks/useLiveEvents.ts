import { EventSchema } from '@fixitbro/shared/wire';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/api';
import { parseSse, type SseFrame } from '../lib/sse';
import { applyEvent, type LiveState } from '../state/live';
import { useApi } from './context';
import { STATE_KEY } from './useDashboard';

export type Connection = 'connecting' | 'live' | 'reconnecting' | 'paused' | 'unauthorized';

const MAX_BACKOFF_MS = 10_000;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    });
  });

/**
 * Streams /api/events with fetch (EventSource cannot send the token header), folds each
 * event into the query cache, and reconnects with backoff, resuming from Last-Event-ID.
 * `paused` closes the stream; resuming picks up from the last event seen (the server sends
 * `reset` if that is too old, and the state is reloaded).
 */
export function useLiveEvents(
  startId: number | null,
  attempt: number,
  paused: boolean,
): Connection {
  const api = useApi();
  const client = useQueryClient();
  const [connection, setConnection] = useState<Connection>('connecting');
  const lastSeen = useRef<string | null>(startId === null ? null : String(startId));

  useEffect(() => {
    if (startId === null || paused) return;
    const ctrl = new AbortController();

    const onFrame = (frame: SseFrame) => {
      if (frame.id !== undefined) lastSeen.current = frame.id;
      if (frame.event === 'reset') {
        void client.invalidateQueries({ queryKey: STATE_KEY });
        return;
      }
      let json: unknown;
      try {
        json = JSON.parse(frame.data);
      } catch {
        return; // Not JSON: skip the frame, keep the stream.
      }
      const event = EventSchema.safeParse(json);
      if (!event.success) return;
      client.setQueryData<LiveState>(STATE_KEY, (old) =>
        old === undefined ? old : applyEvent(old, event.data),
      );
    };

    const read = async (res: Response) => {
      if (res.body === null) return;
      setConnection('live');
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        const { frames, rest } = parseSse(buffer + value);
        buffer = rest;
        frames.forEach(onFrame);
      }
    };

    const aborted = () => ctrl.signal.aborted;
    const loop = async () => {
      for (let failures = 0; !aborted(); failures += 1) {
        try {
          await read(await api.events(lastSeen.current, ctrl.signal));
          failures = 0;
        } catch (error) {
          if (aborted()) return;
          if (error instanceof ApiError && error.status === 401) {
            setConnection('unauthorized');
            return;
          }
        }
        setConnection('reconnecting');
        await sleep(Math.min(MAX_BACKOFF_MS, 500 * 2 ** failures), ctrl.signal);
      }
    };
    void loop();
    return () => {
      ctrl.abort();
      setConnection('connecting');
    };
  }, [api, client, startId, attempt, paused]);

  return paused && connection !== 'unauthorized' ? 'paused' : connection;
}
