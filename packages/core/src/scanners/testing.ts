// Test-only helpers (not exported from the package index).
import { createHash } from 'node:crypto';
import type { CommandRunner, ScanContext } from './context.js';
import { LocalFetcher, type FetchFn } from './fetcher.js';
import type { PageSnapshot } from './snapshot.js';

/** Deterministic random-looking hex, so tests never commit a realistic key literal. */
export const fakeHex = (label: string, n: number): string =>
  createHash('sha256').update(`fixitbro-test-${label}`).digest('hex').slice(0, n);

export const fakeStripeSecret = (): string => ['sk', 'live', fakeHex('stripe', 24)].join('_');

const b64 = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
export const fakeJwt = (role: string): string =>
  [b64({ alg: 'HS256' }), b64({ sub: '42', role }), fakeHex(`sig-${role}`, 32)].join('.');

export function testContext(over: Partial<ScanContext> & { fetchFn?: FetchFn } = {}): ScanContext {
  const { fetchFn, ...rest } = over;
  const run: CommandRunner = () => Promise.reject(new Error('runner must not be called'));
  return {
    targetUrl: 'http://127.0.0.1:4400/',
    projectRoot: '.',
    page: () => Promise.reject(new Error('page must not be loaded')),
    fetch: new LocalFetcher(
      'http://127.0.0.1:4400/',
      fetchFn ?? (() => Promise.reject(new Error('offline'))),
    ),
    networkAudit: false,
    run,
    notes: [],
    ...rest,
  };
}

export function snapshot(
  dom: Partial<PageSnapshot['dom']> = {},
  rest: Partial<PageSnapshot> = {},
): PageSnapshot {
  return {
    dom: {
      url: 'http://127.0.0.1:4400/',
      title: null,
      lang: null,
      metas: [],
      links: [],
      headings: [],
      anchors: [],
      jsonLd: [],
      images: [],
      inlineScripts: [],
      scriptSrcs: [],
      bodyText: '',
      viewportHeight: 720,
      localStorage: [],
      sessionStorage: [],
      indexedDb: [],
      globals: [],
      ...dom,
    },
    responses: [],
    failed: [],
    console: [],
    cookies: [],
    document: null,
    ...rest,
  };
}
