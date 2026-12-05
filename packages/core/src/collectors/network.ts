import type { CDPSession } from 'playwright';
import { z } from 'zod';
import { isBlockedByClient } from '../browser/external.js';
import type { NetworkCause, RawNetworkEvent } from '../issues/raw.js';

const RequestWillBeSent = z.looseObject({
  requestId: z.string(),
  request: z.looseObject({ url: z.string(), method: z.string() }),
  type: z.string().optional(),
});
const ResponseReceived = z.looseObject({
  requestId: z.string(),
  type: z.string().optional(),
  response: z.looseObject({ status: z.number(), url: z.string() }),
});
const LoadingFailed = z.looseObject({
  requestId: z.string(),
  type: z.string().optional(),
  errorText: z.string(),
  canceled: z.boolean().optional(),
  blockedReason: z.string().optional(),
  corsErrorStatus: z.looseObject({ corsError: z.string() }).optional(),
});

interface Pending {
  method: string;
  url: string;
  resourceType: string;
}

const MAX_TRACKED = 2000;

/** Failed requests (status >= 400, CORS, blocked, timeouts) via CDP Network. */
export class NetworkCollector {
  private requests = new Map<string, Pending>();
  private failures = new Map<string, RawNetworkEvent>();

  constructor(private readonly onInvalid: (what: string) => void) {}

  async attach(cdp: CDPSession): Promise<void> {
    cdp.on('Network.requestWillBeSent', (raw) => {
      const p = RequestWillBeSent.safeParse(raw);
      if (!p.success) {
        this.onInvalid('Network.requestWillBeSent');
        return;
      }
      if (this.requests.size >= MAX_TRACKED) return;
      const { request, type } = p.data;
      if (!/^https?:/.test(request.url)) return;
      this.requests.set(p.data.requestId, {
        method: request.method,
        url: redactQuery(request.url),
        resourceType: (type ?? 'Other').toLowerCase(),
      });
    });
    cdp.on('Network.responseReceived', (raw) => {
      const p = ResponseReceived.safeParse(raw);
      if (!p.success) {
        this.onInvalid('Network.responseReceived');
        return;
      }
      const { status } = p.data.response;
      const req = this.requests.get(p.data.requestId);
      if (req === undefined || status < 400) return;
      this.failures.set(p.data.requestId, {
        source: 'network',
        ...req,
        status,
        cause: causeOfStatus(status),
        errorText: null,
      });
    });
    cdp.on('Network.loadingFailed', (raw) => {
      const p = LoadingFailed.safeParse(raw);
      if (!p.success) {
        this.onInvalid('Network.loadingFailed');
        return;
      }
      const req = this.requests.get(p.data.requestId);
      if (req === undefined || p.data.canceled === true) return;
      if (isBlockedByClient(p.data.errorText) || isBlockedByClient(p.data.blockedReason)) return;
      this.failures.set(p.data.requestId, {
        source: 'network',
        ...req,
        status: null,
        cause: causeOfFailure(p.data),
        errorText: p.data.corsErrorStatus?.corsError ?? p.data.blockedReason ?? p.data.errorText,
      });
    });
    await cdp.send('Network.enable');
    // Always fetch fresh code so a re-check sees the edited file.
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  }

  reset(): void {
    this.requests.clear();
    this.failures.clear();
  }

  drain(): RawNetworkEvent[] {
    return [...this.failures.values()];
  }
}

function causeOfStatus(status: number): NetworkCause {
  if (status === 404 || status === 410) return 'not_found';
  if (status === 401 || status === 403) return 'auth';
  if (status === 408 || status === 504) return 'timeout';
  return status >= 500 ? 'server_error' : 'client_error';
}

function causeOfFailure(f: z.infer<typeof LoadingFailed>): NetworkCause {
  if (f.corsErrorStatus !== undefined || f.blockedReason?.startsWith('cor') === true) return 'cors';
  if (/TIMED_OUT/.test(f.errorText)) return 'timeout';
  if (f.blockedReason !== undefined) return 'blocked';
  if (/CONNECTION_REFUSED/.test(f.errorText)) return 'connection_refused';
  return 'failed';
}

/** Keeps query keys, masks values: `?token=abc` -> `?token=REDACTED`. Drops the hash. */
export function redactQuery(raw: string): string {
  if (!URL.canParse(raw)) return raw;
  const url = new URL(raw);
  url.hash = '';
  url.username = '';
  url.password = '';
  for (const key of [...url.searchParams.keys()]) url.searchParams.set(key, 'REDACTED');
  return url.href;
}
