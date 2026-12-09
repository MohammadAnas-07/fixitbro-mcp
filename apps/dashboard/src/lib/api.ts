import {
  DashboardStateSchema,
  FixAllPreviewSchema,
  FixPlanViewSchema,
  IssueSchema,
  type DashboardState,
  type FixAllPreview,
  type FixPlanView,
  type Issue,
  type PromptKind,
} from '@fixitbro/shared/wire';
import { z } from 'zod';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    /** Seconds, from Retry-After on 429. */
    readonly retryAfter: number | null = null,
    /** The server's own message (refusal reasons are safe to show). */
    readonly detail: string | null = null,
  ) {
    super(detail ?? `Request failed (${String(status)})`);
    this.name = 'ApiError';
  }
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

const STATE_TIMEOUT_MS = 10_000;
const IgnoreResponse = z.object({ issue: IssueSchema });
const DryRunResponse = z.object({ plan: FixPlanViewSchema });
const UndoResponse = z.object({ undone: z.array(z.uuid()) });
const PromptResponse = z.object({
  text: z.string().max(20_000),
  findings: z.number().int().nonnegative(),
});
export type Prompt = z.infer<typeof PromptResponse>;
const ErrorBody = z.object({ error: z.string().max(500) });

async function errorDetail(res: Response): Promise<string | null> {
  try {
    const parsed = ErrorBody.safeParse(await res.json());
    return parsed.success ? parsed.data.error : null;
  } catch {
    // Not JSON (e.g. a proxy page): no detail.
    return null;
  }
}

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
      throw new ApiError(
        res.status,
        Number.isFinite(retry) && retry > 0 ? retry : null,
        await errorDetail(res),
      );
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
    /** Plans the fix for an issue; writes nothing. */
    async dryRun(id: string): Promise<FixPlanView> {
      const res = await post(`/api/issues/${encodeURIComponent(id)}/dry-run`, {});
      return (await parse(res, DryRunResponse)).plan;
    },
    /** Applies a stored plan; progress arrives as fix.updated events. */
    async fix(id: string, planId: string): Promise<void> {
      await post(`/api/issues/${encodeURIComponent(id)}/fix`, { planId });
    },
    async fixAllPreview(): Promise<FixAllPreview> {
      return parse(await post('/api/fix-all', { confirm: false }), FixAllPreviewSchema);
    },
    async fixAll(): Promise<void> {
      await post('/api/fix-all', { confirm: true });
    },
    /** A ready fix prompt for one kind (and how many findings it lists), from all its open findings or the given ids. */
    async prompt(kind: PromptKind, findingIds?: readonly string[]): Promise<Prompt> {
      const res = await post(
        '/api/prompt',
        findingIds === undefined ? { kind } : { kind, findingIds },
      );
      return parse(res, PromptResponse);
    },
    /** A fix id or a fix_all run id. */
    async undo(id: string): Promise<string[]> {
      const res = await post(`/api/fixes/${encodeURIComponent(id)}/undo`, {});
      return (await parse(res, UndoResponse)).undone;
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
