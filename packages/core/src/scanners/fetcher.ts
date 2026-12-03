import { isLocalHostname } from '@fixitbro/shared';
import { FixItBroError } from '../errors.js';

export interface FetchResult {
  url: string;
  status: number;
  /** Lower-case header names. */
  headers: Record<string, string>;
  /** Text body, capped at MAX_BODY_BYTES. */
  body: string;
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

const MAX_BODY_BYTES = 1024 * 1024;
const TIMEOUT_MS = 5000;

/**
 * GET-only HTTP client bound to the target origin (localhost only). Never follows redirects,
 * so a probe can not be bounced to another host. One instance (and cache) per scan run.
 */
export class LocalFetcher {
  readonly origin: string;
  /** Every URL actually requested, in order. */
  readonly requested: string[] = [];
  private readonly cache = new Map<string, Promise<FetchResult | null>>();

  constructor(
    targetUrl: string,
    private readonly fetchFn: FetchFn = fetch,
  ) {
    const url = new URL(targetUrl);
    if (!/^https?:$/.test(url.protocol) || !isLocalHostname(url.hostname)) {
      throw new FixItBroError('Scans run against localhost only.');
    }
    this.origin = url.origin;
  }

  /** Fetches a same-origin path or URL. Resolves null when the request fails before a response. */
  get(pathOrUrl: string): Promise<FetchResult | null> {
    const url = new URL(pathOrUrl, this.origin);
    if (url.origin !== this.origin) {
      return Promise.reject(new FixItBroError('Scans only request the target origin.'));
    }
    url.hash = '';
    const key = url.href;
    let pending = this.cache.get(key);
    if (pending === undefined) {
      pending = this.request(key);
      this.cache.set(key, pending);
    }
    return pending;
  }

  private async request(url: string): Promise<FetchResult | null> {
    this.requested.push(url);
    try {
      const res = await this.fetchFn(url, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const headers: Record<string, string> = {};
      res.headers.forEach((value, name) => {
        headers[name.toLowerCase()] = value;
      });
      return { url, status: res.status, headers, body: await readCapped(res) };
    } catch {
      // Unreachable path or timeout: the probe simply has no answer.
      return null;
    }
  }
}

async function readCapped(res: Response): Promise<string> {
  if (res.body === null) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= MAX_BODY_BYTES) {
      await reader.cancel();
      break;
    }
  }
  return Buffer.concat(chunks).subarray(0, MAX_BODY_BYTES).toString('utf8');
}
