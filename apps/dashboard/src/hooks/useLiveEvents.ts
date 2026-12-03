import { EventSchema } from '@fixitbro/shared/wire';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError } from '../lib/api';
import { parseSse, type SseFrame } from '../lib/sse';
import { applyEvent, type LiveState } from '../state/live';
import { useApi } from './context';
import { STATE_KEY } from './useDashboard';

export type Connection = 'connecting' | 'live' | 'reconnecting' | 'unauthorized';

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
 */
export function useLiveEvents(startId: number | null, attempt: number): Connection {
  const api = useApi();
  const client = useQueryClient();
  const [connection, setConnection] = useState<Connection>('connecting');

  useEffect(() => {
    if (startId === null) return;
    const ctrl = new AbortController();
    let lastId: string | null = String(startId);

    const onFrame = (frame: SseFrame) => {
      if (frame.id !== undefined) lastId = frame.id;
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
          await read(await api.events(lastId, ctrl.signal));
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
    };
  }, [api, client, startId, attempt]);

  return connection;
}
