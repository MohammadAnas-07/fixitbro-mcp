import {
  DashboardStateSchema,
  IssueSchema,
  type DashboardState,
  type Issue,
} from '@fixitbro/shared/wire';
import { z } from 'zod';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** Seconds, from Retry-After on 429. */
    readonly retryAfter: number | null = null,
  ) {
    super(`Request failed (${String(status)})`);
    this.name = 'ApiError';
  }
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const STATE_TIMEOUT_MS = 10_000;
const IgnoreResponse = z.object({ issue: IssueSchema });

export type Api = ReturnType<typeof createApi>;

/** Typed client for the dashboard server. Every response is schema-checked. */
export function createApi(token: string, fetchFn: FetchFn = (u, i) => fetch(u, i)) {
  const auth = `Bearer ${token}`;

  async function call(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('authorization', auth);
    const res = await fetchFn(url, { ...init, headers });
    if (!res.ok) {
      const retry = Number(res.headers.get('retry-after'));
      throw new ApiError(res.status, Number.isFinite(retry) && retry > 0 ? retry : null);
    }
    return res;
  }

  async function parse<T>(res: Response, schema: z.ZodType<T>): Promise<T> {
    const parsed = schema.safeParse(await res.json());
    // 0 = the server answered something this dashboard does not understand.
    if (!parsed.success) throw new ApiError(0);
    return parsed.data;
  }

  const post = (url: string, body: unknown) =>
    call(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  return {
    async state(): Promise<DashboardState> {
      const res = await call('/api/state', { signal: AbortSignal.timeout(STATE_TIMEOUT_MS) });
      return parse(res, DashboardStateSchema);
    },
    async scan(): Promise<void> {
      await post('/api/scan', {});
    },
    async ignore(id: string, ignored: boolean): Promise<Issue> {
      const res = await post(`/api/issues/${encodeURIComponent(id)}/ignore`, { ignored });
      return (await parse(res, IgnoreResponse)).issue;
    },
    /** Raw SSE response; the caller reads the stream (EventSource cannot send headers). */
    events(lastEventId: string | null, signal: AbortSignal): Promise<Response> {
      return call('/api/events', {
        signal,
        headers: lastEventId === null ? {} : { 'last-event-id': lastEventId },
      });
    },
  };
}
