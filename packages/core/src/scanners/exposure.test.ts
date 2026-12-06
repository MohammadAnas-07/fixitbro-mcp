import { describe, expect, it } from 'vitest';
import { exposureScanner, PROBE_PATHS } from './exposure.js';
import { LocalFetcher, type FetchFn } from './fetcher.js';
import { snapshot, testContext } from './testing.js';

interface Call {
  url: string;
  init: RequestInit;
}

function recorder(respond: (url: URL) => Response): { calls: Call[]; fetchFn: FetchFn } {
  const calls: Call[] = [];
  const fetchFn: FetchFn = (url, init) => {
    calls.push({ url, init });
    return Promise.resolve(respond(new URL(url)));
  };
  return { calls, fetchFn };
}

describe('exposure probes', () => {
  it('next dev server (Turbopack HMR client loaded): skips source maps and says why', async () => {
    const origin = 'http://127.0.0.1:4400';
    const hmr = `${origin}/_next/static/chunks/%5Bturbopack%5D_browser_dev_hmr-client_hmr-client_ts_0e27.js`;
    const ctx = testContext({
      fetchFn: (url) =>
        Promise.resolve(
          url.endsWith('.map')
            ? new Response('{"version":3}', { status: 200 })
            : new Response('not found', { status: 404 }),
        ),
      page: () =>
        Promise.resolve(
          snapshot(
            { scriptSrcs: [hmr, `${origin}/_next/static/chunks/app_page.js`] },
            {
              responses: [
                { url: hmr, status: 200, resourceType: 'script', headers: {}, size: 1, body: '' },
              ],
            },
          ),
        ),
    });
    const found = await exposureScanner.scan(ctx);
    expect(found.filter((d) => d.title.startsWith('Source map'))).toEqual([]);
    expect(ctx.notes.join(' ')).toMatch(/Next.js dev server detected/);
  });

  it('only GETs the fixed path list (+ .map of loaded same-origin scripts) on the target origin, never following redirects', async () => {
    const { calls, fetchFn } = recorder((url) =>
      url.pathname === '/admin'
        ? new Response(null, { status: 302, headers: { location: 'http://example.com/steal' } })
        : new Response('not found', { status: 404 }),
    );
    const ctx = testContext({
      fetchFn,
      page: () =>
        Promise.resolve(
          snapshot({
            scriptSrcs: [
              'http://127.0.0.1:4400/assets/app.js',
              'https://cdn.example.com/lib.js',
              'http://127.0.0.1:4400/vendor.js?v=1',
            ],
          }),
        ),
    });
    await exposureScanner.scan(ctx);

    const allowed = new Set<string>([...PROBE_PATHS, '/assets/app.js.map', '/vendor.js.map']);
    expect(calls.length).toBeGreaterThan(0);
    for (const { url, init } of calls) {
      const u = new URL(url);
      expect(u.origin).toBe('http://127.0.0.1:4400');
      expect(allowed.has(`${u.pathname}${u.search}`)).toBe(true);
      expect(init.method).toBe('GET');
      expect(init.redirect).toBe('manual');
    }
    expect(calls.some((c) => c.url.includes('example.com'))).toBe(false);
  });

  it('refuses non-local targets and cross-origin requests', async () => {
    expect(() => new LocalFetcher('http://example.com/')).toThrow(/localhost/);
    expect(() => new LocalFetcher('http://10.0.0.5:3000/')).toThrow(/localhost/);
    const fetcher = new LocalFetcher('http://localhost:3000/', () =>
      Promise.reject(new Error('must not be called')),
    );
    await expect(fetcher.get('http://example.com/.env')).rejects.toThrow(/target origin/);
    await expect(fetcher.get('//evil.test/x')).rejects.toThrow(/target origin/);
    expect(fetcher.requested).toEqual([]);
  });

  it('reports a served .env as critical without echoing its values', async () => {
    const secret = 'Q'.repeat(3) + 'z9'.repeat(12);
    const { fetchFn } = recorder((url) =>
      url.pathname === '/.env'
        ? new Response(`NODE_ENV=development\nAPI_SECRET=${secret}\n`, { status: 200 })
        : new Response('not found', { status: 404 }),
    );
    const ctx = testContext({ fetchFn, page: () => Promise.resolve(snapshot()) });
    const found = await exposureScanner.scan(ctx);
    const env = found.find((d) => d.title === 'Environment file served at /.env');
    expect(env).toMatchObject({ severity: 'critical', fix_kind: 'manual' });
    expect(env?.fix_hint).toMatch(/^Rotate every key/);
    expect(JSON.stringify(found)).not.toContain(secret);
  });

  it('ignores SPA fallbacks that return index.html for every path', async () => {
    const html = '<!doctype html><html><body>app</body></html>';
    const { fetchFn } = recorder(() => new Response(html, { status: 200 }));
    const ctx = testContext({ fetchFn, page: () => Promise.resolve(snapshot()) });
    expect(await exposureScanner.scan(ctx)).toEqual([]);
  });

  it('caches: each URL is requested once per run', async () => {
    const { calls, fetchFn } = recorder(() => new Response('x', { status: 404 }));
    const fetcher = new LocalFetcher('http://127.0.0.1:4400/', fetchFn);
    await Promise.all([fetcher.get('/robots.txt'), fetcher.get('/robots.txt#a')]);
    await fetcher.get('http://127.0.0.1:4400/robots.txt');
    expect(calls).toHaveLength(1);
  });
});
