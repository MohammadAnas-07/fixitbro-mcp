import { describe, expect, it } from 'vitest';
import { assetsScanner } from './assets.js';
import { browserSecretsScanner } from './browserSecrets.js';
import type { Scanner } from './context.js';
import { headersScanner } from './headers.js';
import { prodRiskScanner } from './prodRisk.js';
import { seoScanner } from './seo.js';
import type { PageImage, PageSnapshot, RecordedResponse } from './snapshot.js';
import { fakeJwt, fakeStripeSecret, snapshot, testContext } from './testing.js';

const URL0 = 'http://127.0.0.1:4400/';

function doc(headers: Record<string, string> = {}, body = '<html></html>'): RecordedResponse {
  return { url: URL0, status: 200, resourceType: 'document', headers, size: body.length, body };
}

function script(path: string, body: string): RecordedResponse {
  const url = new URL(path, URL0).href;
  return { url, status: 200, resourceType: 'script', headers: {}, size: body.length, body };
}

async function run(scanner: Scanner, snap: PageSnapshot, status = 404) {
  const ctx = testContext({
    page: () => Promise.resolve(snap),
    fetchFn: () => Promise.resolve(new Response('not found', { status })),
  });
  const found = await scanner.scan(ctx);
  return { found, titles: found.map((d) => d.title), json: JSON.stringify(found) };
}

const image = (over: Partial<PageImage>): PageImage => ({
  src: `${URL0}img.png`,
  alt: 'A photo',
  widthAttr: true,
  heightAttr: true,
  naturalWidth: 100,
  naturalHeight: 100,
  displayWidth: 100,
  displayHeight: 100,
  top: 0,
  loading: null,
  decorative: false,
  complete: true,
  ...over,
});

describe('browser secrets scanner', () => {
  it('flags a leaked key as critical/manual with a rotate hint, a stored token as high, and redacts both', async () => {
    const key = fakeStripeSecret();
    const jwt = fakeJwt('authenticated');
    const { found, json } = await run(
      browserSecretsScanner,
      snapshot(
        { localStorage: [['authToken', jwt]] },
        { responses: [script('/assets/app.js', `const k = "${key}";`)] },
      ),
    );
    const leaked = found.find((d) => d.severity === 'critical');
    expect(leaked).toMatchObject({ fix_kind: 'manual', type: 'secret' });
    expect(leaked?.fix_hint).toMatch(/rotate this key first/i);
    const stored = found.find((d) => d.details['source'] === 'localStorage');
    expect(stored).toMatchObject({ severity: 'high' });
    expect(stored?.fix_hint).toMatch(/HttpOnly Secure SameSite cookie/);
    expect(json).not.toContain(key);
    expect(json).not.toContain(jwt);
  });

  it('treats publishable and anon keys as info only', async () => {
    const pk = ['pk', 'test', 'a1B2c3D4e5F6g7H8i9J0k1L2'].join('_');
    const { found } = await run(
      browserSecretsScanner,
      snapshot({ globals: [['APP_CONFIG', JSON.stringify({ pk, anon: fakeJwt('anon') })]] }),
    );
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((d) => d.severity === 'info')).toBe(true);
  });
});

describe('headers scanner', () => {
  it('reports missing security headers, CORS * with credentials and weak cookie flags', async () => {
    const api: RecordedResponse = {
      url: `${URL0}api/public`,
      status: 200,
      resourceType: 'fetch',
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-credentials': 'true' },
      size: 2,
      body: '{}',
    };
    const { found, titles } = await run(
      headersScanner,
      snapshot({}, { document: doc({ 'set-cookie': 'sid=abc; Path=/' }), responses: [api] }),
    );
    expect(titles).toEqual(
      expect.arrayContaining([
        'No Content-Security-Policy header',
        'X-Content-Type-Options is not nosniff',
        'CORS allows any origin with credentials on /api/public',
        'Cookie "sid" is set without HttpOnly',
      ]),
    );
    // localhost is http: HSTS and Secure findings are Low with a production note.
    for (const t of ['No Strict-Transport-Security header', 'Cookie "sid" is set without Secure']) {
      const d = found.find((x) => x.title === t);
      expect(d?.severity).toBe('low');
      expect(d?.prod_risk.length).toBeGreaterThan(10);
    }
  });

  it('reports X-Powered-By as low with a hint to disable it, and not when absent', async () => {
    const withHeader = await run(
      headersScanner,
      snapshot({}, { document: doc({ 'x-powered-by': 'Express' }) }),
    );
    const d = withHeader.found.find(
      (x) => x.title === 'X-Powered-By header reveals the server stack',
    );
    expect(d?.severity).toBe('low');
    expect(d?.evidence).toContain('X-Powered-By: Express');
    expect(d?.fix_hint).toMatch(/disable/i);
    const without = await run(headersScanner, snapshot({}, { document: doc({}) }));
    expect(without.titles).not.toContain('X-Powered-By header reveals the server stack');
  });
});

describe('headers scanner on a dev server', () => {
  const NOTE = 'Dev server: set this in your production hosting or server code';

  it('caps header findings at low, adds the dev note and flags them for the health score', async () => {
    const vite = script(`${URL0}@vite/client`, '');
    const { found } = await run(
      headersScanner,
      snapshot({}, { document: doc({ 'x-powered-by': 'Express' }), responses: [vite] }),
    );
    const headers = found.filter((x) => x.type === 'header');
    expect(headers.length).toBeGreaterThan(3);
    for (const d of headers) {
      expect(d.severity).toBe('low');
      expect(d.fix_hint).toContain(NOTE);
      expect(d.details).toMatchObject({ dev_server: true });
    }
  });

  it('detects Next dev and webpack/CRA dev servers', async () => {
    for (const path of ['_next/webpack-hmr', 'static/js/bundle.js']) {
      const { found } = await run(
        headersScanner,
        snapshot({}, { document: doc({}), responses: [script(`${URL0}${path}`, '')] }),
      );
      expect(found.find((x) => x.title === 'No Content-Security-Policy header')?.severity).toBe(
        'low',
      );
    }
  });

  it('keeps full severity on a non-dev target', async () => {
    const { found } = await run(headersScanner, snapshot({}, { document: doc({}) }));
    const csp = found.find((x) => x.title === 'No Content-Security-Policy header');
    expect(csp?.severity).toBe('medium');
    expect(csp?.fix_hint).not.toContain(NOTE);
  });
});

describe('third-party requests', () => {
  const ext = (url: string, resourceType = 'script'): RecordedResponse => ({
    url,
    status: 200,
    resourceType,
    headers: {},
    size: 10,
    body: null,
  });

  it('lists each external origin once as an info finding, local ones never', async () => {
    const { found } = await run(
      headersScanner,
      snapshot(
        {},
        {
          document: doc({}),
          responses: [
            ext('https://fonts.example.com/a.css?key=FAKE_API_KEY_EXAMPLE', 'stylesheet'),
            ext('https://fonts.example.com/b.woff2', 'font'),
            ext('http://localhost:5173/x.js'),
            ext(`${URL0}app.js`),
          ],
          failed: [
            {
              url: 'https://cdn.example.org/t.js',
              resourceType: 'script',
              error: 'net::ERR_BLOCKED_BY_CLIENT',
            },
          ],
        },
      ),
    );
    const third = found.filter((d) => d.details.rule === 'third_party');
    expect(third.map((d) => d.title).sort()).toEqual([
      'Page loads from a third party: https://cdn.example.org',
      'Page loads from a third party: https://fonts.example.com',
    ]);
    for (const d of third) {
      expect(d).toMatchObject({ severity: 'info', type: 'exposure', fix_kind: 'manual' });
    }
    expect(JSON.stringify(third)).not.toContain('FAKE_API_KEY_EXAMPLE');
    const blocked = third.find((d) => d.title.includes('cdn.example.org'));
    expect(blocked?.evidence).toMatch(/blocked/i);
  });
});

describe('seo scanner', () => {
  it('reports missing title/description/canonical, noindex and missing robots/sitemap', async () => {
    const { titles } = await run(
      seoScanner,
      snapshot(
        { metas: [{ key: 'robots', content: 'noindex' }], headings: [{ level: 1, text: 'x' }] },
        { document: doc() },
      ),
    );
    expect(titles).toEqual(
      expect.arrayContaining([
        'Page has no <title>',
        'No meta description',
        'No canonical link',
        'Page is marked noindex (meta robots)',
        'No robots.txt',
        'No sitemap at /sitemap.xml',
      ]),
    );
  });

  it('flags titles only outside 20-70 characters and descriptions outside 50-165', async () => {
    const lengths = async (title: number, description: number) =>
      (
        await run(
          seoScanner,
          snapshot(
            {
              title: 't'.repeat(title),
              metas: [{ key: 'description', content: 'd'.repeat(description) }],
            },
            { document: doc() },
          ),
        )
      ).found.map((d) => d.details.rule);
    expect(await lengths(20, 50)).not.toContain('title_length');
    expect(await lengths(20, 50)).not.toContain('description_length');
    expect(await lengths(70, 165)).not.toContain('title_length');
    expect(await lengths(70, 165)).not.toContain('description_length');
    expect(await lengths(19, 49)).toEqual(
      expect.arrayContaining(['title_length', 'description_length']),
    );
    expect(await lengths(71, 166)).toEqual(
      expect.arrayContaining(['title_length', 'description_length']),
    );
  });

  it('reports a missing robots.txt and sitemap as info, with the fix hint', async () => {
    const { found } = await run(
      seoScanner,
      snapshot({ title: 't'.repeat(40) }, { document: doc() }),
    );
    for (const rule of ['robots_missing', 'sitemap_missing']) {
      const d = found.find((f) => f.details.rule === rule);
      expect(d).toMatchObject({ severity: 'info' });
      expect(d?.fix_hint).toMatch(/robots|sitemap/i);
    }
  });

  it('checks title length and heading order', async () => {
    const { titles } = await run(
      seoScanner,
      snapshot(
        {
          title: 'Short',
          headings: [
            { level: 1, text: 'a' },
            { level: 3, text: 'b' },
          ],
        },
        { document: doc() },
      ),
    );
    expect(titles).toContain('Title is 5 characters (aim for 20-70)');
    expect(titles).toContain('Heading level skips from h1 to h3');
  });
});

describe('assets scanner', () => {
  it('finds broken, unsized, alt-less, oversized and eager below-the-fold images', async () => {
    const big: RecordedResponse = {
      url: `${URL0}hero.png`,
      status: 200,
      resourceType: 'image',
      headers: {},
      size: 900_000,
      body: null,
    };
    const { titles } = await run(
      assetsScanner,
      snapshot(
        {
          images: [
            image({ src: `${URL0}broken.png`, naturalWidth: 0, naturalHeight: 0 }),
            image({
              src: `${URL0}hero.png`,
              alt: null,
              widthAttr: false,
              heightAttr: false,
              naturalWidth: 2000,
              naturalHeight: 2000,
              displayWidth: 200,
              displayHeight: 200,
              top: 3000,
            }),
          ],
        },
        { responses: [big] },
      ),
    );
    expect(titles).toEqual(
      expect.arrayContaining([
        'Broken image: /broken.png',
        'Image without alt text: /hero.png',
        'Image without width/height: /hero.png',
        'Oversized image: /hero.png',
        'Below-the-fold image is not lazy-loaded: /hero.png',
      ]),
    );
  });

  it('create-vite template: alt="" and a small @2x image are not reported', async () => {
    // 343x361 PNG (13 KB) shown at 170x179 with alt="", as in the stock React template.
    const hero: RecordedResponse = {
      url: `${URL0}hero.png`,
      status: 200,
      resourceType: 'image',
      headers: {},
      size: 13_057,
      body: null,
    };
    const { titles } = await run(
      assetsScanner,
      snapshot(
        {
          images: [
            image({
              src: `${URL0}hero.png`,
              alt: '',
              naturalWidth: 343,
              naturalHeight: 361,
              displayWidth: 170,
              displayHeight: 179,
            }),
          ],
        },
        { responses: [hero] },
      ),
    );
    expect(titles.filter((t) => t.includes('/hero.png'))).toEqual([]);
  });

  it('does not report a request the browser blocked on purpose as a broken asset', async () => {
    const { found } = await run(
      assetsScanner,
      snapshot(
        { images: [image({})] },
        {
          failed: [
            {
              url: 'https://cdn.example.org/t.js',
              resourceType: 'script',
              error: 'net::ERR_BLOCKED_BY_CLIENT',
            },
          ],
        },
      ),
      200,
    );
    expect(found.filter((d) => d.title.startsWith('Failed to load'))).toEqual([]);
  });

  it('stays quiet for a sized, small, described image', async () => {
    const { found } = await run(assetsScanner, snapshot({ images: [image({})] }), 200);
    expect(found.filter((d) => d.severity !== 'info')).toEqual([]);
  });
});

describe('prod-risk scanner', () => {
  it('ignores TODOs inside Turbopack runtime chunks (framework code, not the app)', async () => {
    const { titles } = await run(
      prodRiskScanner,
      snapshot(
        {},
        {
          responses: [
            script('/_next/static/chunks/turbopack-_0s0pk1o31ix7q._.js', '// TODO: runtime'),
            script('/_next/static/chunks/%5Bturbopack%5D_b0j2p6._.js', '// TODO: runtime'),
          ],
        },
      ),
    );
    expect(titles.filter((t) => t.startsWith('TODO'))).toEqual([]);
  });

  it('finds debugger statements, data-like console.log and dev warnings', async () => {
    const { titles } = await run(
      prodRiskScanner,
      snapshot(
        {},
        {
          responses: [script('/assets/app.js', 'function f() {\n  debugger;\n}')],
          console: [
            { type: 'log', text: 'user {email: dev@example.test, plan: pro}' },
            {
              type: 'warning',
              text: 'Warning: Each child in a list should have a unique "key" prop.',
            },
          ],
        },
      ),
    );
    expect(titles).toEqual(
      expect.arrayContaining([
        'debugger statement in /assets/app.js',
        'console.log prints data-like content (1)',
        'Framework dev-mode warnings in console (1)',
      ]),
    );
  });
});
