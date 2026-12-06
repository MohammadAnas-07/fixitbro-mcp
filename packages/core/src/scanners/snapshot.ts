import type { Page, Response } from 'playwright';
import { z } from 'zod';

const MAX_BODIES = 150;
const MAX_BODY_CHARS = 1024 * 1024;
const MAX_CONSOLE = 300;
const BODY_TYPES = new Set(['document', 'script', 'xhr', 'fetch', 'stylesheet']);

export interface RecordedResponse {
  url: string;
  status: number;
  resourceType: string;
  /** Lower-case names; `set-cookie` lines joined with "\n". */
  headers: Record<string, string>;
  /** Body size in bytes (content-length, else measured). */
  size: number | null;
  /** Text body for documents, scripts, CSS and API calls (capped). */
  body: string | null;
}

export interface ConsoleLine {
  type: string;
  text: string;
}

/** Records responses, failed requests and console output of the page since the last reset. */
export class PageRecorder {
  responses: RecordedResponse[] = [];
  failed: { url: string; resourceType: string; error: string }[] = [];
  console: ConsoleLine[] = [];
  private pending: Promise<void>[] = [];
  private bodies = 0;

  attach(page: Page): void {
    page.on('response', (res) => {
      this.pending.push(this.record(res));
    });
    page.on('requestfailed', (req) => {
      this.failed.push({
        url: req.url(),
        resourceType: req.resourceType(),
        error: req.failure()?.errorText ?? 'failed',
      });
    });
    page.on('console', (msg) => {
      if (this.console.length < MAX_CONSOLE)
        this.console.push({ type: msg.type(), text: msg.text() });
    });
  }

  reset(): void {
    this.responses = [];
    this.failed = [];
    this.console = [];
    this.pending = [];
    this.bodies = 0;
  }

  /** Waits for in-flight body reads. */
  async settle(): Promise<void> {
    await Promise.all(this.pending);
  }

  private async record(res: Response): Promise<void> {
    const req = res.request();
    const resourceType = req.resourceType();
    try {
      const headers: Record<string, string> = {};
      for (const { name, value } of await res.headersArray()) {
        const key = name.toLowerCase();
        headers[key] = key in headers ? `${headers[key] ?? ''}\n${value}` : value;
      }
      const wantBody =
        BODY_TYPES.has(resourceType) && this.bodies < MAX_BODIES && res.status() < 300;
      let body: string | null = null;
      let size = Number(headers['content-length'] ?? Number.NaN);
      if (wantBody || resourceType === 'image') {
        const buf = await res.body();
        size = buf.byteLength;
        if (wantBody) {
          this.bodies += 1;
          body = buf.subarray(0, MAX_BODY_CHARS).toString('utf8');
        }
      }
      this.responses.push({
        url: res.url(),
        status: res.status(),
        resourceType,
        headers,
        size: Number.isFinite(size) ? size : null,
        body,
      });
    } catch {
      // Body gone (redirect, navigation, closed page): keep what is known.
      this.responses.push({
        url: res.url(),
        status: res.status(),
        resourceType,
        headers: {},
        size: null,
        body: null,
      });
    }
  }
}

const ImageSchema = z.object({
  src: z.string(),
  alt: z.string().nullable(),
  widthAttr: z.boolean(),
  heightAttr: z.boolean(),
  naturalWidth: z.number(),
  naturalHeight: z.number(),
  displayWidth: z.number(),
  displayHeight: z.number(),
  top: z.number(),
  loading: z.string().nullable(),
  decorative: z.boolean(),
  complete: z.boolean(),
});
export type PageImage = z.infer<typeof ImageSchema>;

const DomSchema = z.object({
  url: z.string(),
  title: z.string().nullable(),
  lang: z.string().nullable(),
  metas: z.array(z.object({ key: z.string(), content: z.string() })),
  links: z.array(z.object({ rel: z.string(), href: z.string() })),
  headings: z.array(z.object({ level: z.number(), text: z.string() })),
  anchors: z.array(z.string()),
  jsonLd: z.array(z.string()),
  images: z.array(ImageSchema),
  inlineScripts: z.array(z.string()),
  scriptSrcs: z.array(z.string()),
  bodyText: z.string(),
  viewportHeight: z.number(),
  localStorage: z.array(z.tuple([z.string(), z.string()])),
  sessionStorage: z.array(z.tuple([z.string(), z.string()])),
  indexedDb: z.array(z.string()),
  globals: z.array(z.tuple([z.string(), z.string()])),
});
type PageDom = z.infer<typeof DomSchema>;

interface PageCookie {
  name: string;
  value: string;
}

export interface PageSnapshot {
  dom: PageDom;
  responses: RecordedResponse[];
  failed: PageRecorder['failed'];
  console: ConsoleLine[];
  cookies: PageCookie[];
  /** The main document response, if recorded. */
  document: RecordedResponse | null;
}

/** Next's dev HMR client: Turbopack's hmr-client chunk, or webpack's react-refresh / webpack-hmr. */
const NEXT_DEV =
  /^\/_next\/(?:webpack-hmr|static\/chunks\/(?:react-refresh\.js|[^/]{0,200}hmr-client))/;

/**
 * The dev server serving the page, from the HMR client it loaded (/@vite/client, Next's HMR chunk).
 * A dev server always serves source maps and dev bundles, so findings about those say nothing
 * about production.
 */
export function devServer(snap: PageSnapshot): DevServer | null {
  for (const r of snap.responses) {
    if (!URL.canParse(r.url)) continue;
    const path = new URL(r.url).pathname;
    if (path === '/@vite/client') return DEV_SERVERS.vite;
    if (NEXT_DEV.test(path)) return DEV_SERVERS.next;
  }
  return null;
}

export interface DevServer {
  name: string;
  /** How to serve a production build locally. */
  prodCommand: string;
}

const DEV_SERVERS = {
  vite: { name: 'Vite', prodCommand: 'vite build && vite preview' },
  next: { name: 'Next.js', prodCommand: 'next build && next start' },
} satisfies Record<string, DevServer>;

/** Reads DOM, storage and globals in one evaluate call, plus everything the recorder saw. */
export async function takeSnapshot(page: Page, recorder: PageRecorder): Promise<PageSnapshot> {
  await recorder.settle();
  const dom = DomSchema.parse(await page.evaluate(collectDom));
  const cookies = (await page.context().cookies(dom.url)).map((c) => ({
    name: c.name,
    value: c.value,
  }));
  const pageUrl = stripHash(dom.url);
  const document =
    recorder.responses.find((r) => r.resourceType === 'document' && stripHash(r.url) === pageUrl) ??
    recorder.responses.find((r) => r.resourceType === 'document') ??
    null;
  return {
    dom,
    responses: recorder.responses,
    failed: recorder.failed,
    console: recorder.console,
    cookies,
    document,
  };
}

function stripHash(url: string): string {
  return url.split('#')[0] ?? url;
}

/** Runs inside the page. Must be self-contained (no closures over Node values). */
async function collectDom(): Promise<unknown> {
  const MAX = 200;
  const text = (s: string | null | undefined, n = 300) => (s ?? '').trim().slice(0, n);
  // Circular or exotic objects are not config blobs.
  const stringify = (v: unknown): string | null => {
    try {
      const json = JSON.stringify(v);
      return typeof json === 'string' ? json : null;
    } catch {
      return null;
    }
  };
  const storage = (s: Storage): [string, string][] => {
    const out: [string, string][] = [];
    for (let i = 0; i < Math.min(s.length, MAX); i += 1) {
      const key = s.key(i);
      if (key !== null) out.push([key, text(s.getItem(key), 4000)]);
    }
    return out;
  };
  const metas = [...document.querySelectorAll('meta')].map((m) => ({
    key: (
      m.getAttribute('name') ??
      m.getAttribute('property') ??
      m.getAttribute('http-equiv') ??
      ''
    ).toLowerCase(),
    content: text(m.getAttribute('content'), 1000),
  }));
  const links = [...document.querySelectorAll('link[rel]')].map((l) => ({
    rel: (l.getAttribute('rel') ?? '').toLowerCase(),
    href: (l as HTMLLinkElement).href,
  }));
  const headings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')]
    .slice(0, MAX)
    .map((h) => ({ level: Number(h.tagName.slice(1)), text: text(h.textContent, 120) }));
  const anchors = [...document.querySelectorAll('a[href]')]
    .map((a) => (a as HTMLAnchorElement).href)
    .slice(0, MAX);
  const scripts = [...document.querySelectorAll('script')];
  const jsonLd = scripts
    .filter((s) => s.type === 'application/ld+json')
    .map((s) => text(s.textContent, 20000));
  const inlineScripts = scripts
    .filter((s) => !s.src && s.type !== 'application/ld+json')
    .map((s) => text(s.textContent, 50000))
    .slice(0, 50);
  const scriptSrcs = scripts.filter((s) => s.src).map((s) => s.src);
  const images = [...document.querySelectorAll('img')].slice(0, MAX).map((img) => {
    const rect = img.getBoundingClientRect();
    return {
      src: img.currentSrc || img.src,
      alt: img.getAttribute('alt'),
      widthAttr: img.hasAttribute('width') || img.style.width !== '',
      heightAttr: img.hasAttribute('height') || img.style.height !== '',
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      displayWidth: Math.round(rect.width),
      displayHeight: Math.round(rect.height),
      top: Math.round(rect.top + window.scrollY),
      loading: img.getAttribute('loading'),
      decorative:
        img.getAttribute('role') === 'presentation' ||
        img.getAttribute('aria-hidden') === 'true' ||
        (rect.width > 0 && rect.width <= 32 && rect.height <= 32),
      complete: img.complete,
    };
  });
  // Globals the page added: compare with a pristine window from a blank iframe.
  const frame = document.createElement('iframe');
  frame.style.display = 'none';
  document.body.appendChild(frame);
  const pristine = new Set(Object.getOwnPropertyNames(frame.contentWindow ?? {}));
  frame.remove();
  const globals: [string, string][] = [];
  const win = window as unknown as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(window)) {
    if (pristine.has(key) || globals.length >= MAX) continue;
    let value: unknown;
    try {
      value = win[key];
    } catch {
      continue;
    }
    if (typeof value === 'string') globals.push([key, text(value, 4000)]);
    else if (value !== null && typeof value === 'object' && !(value instanceof Node)) {
      const json = stringify(value);
      if (json !== null) globals.push([key, json.slice(0, 4000)]);
    }
  }
  const indexedDb = await indexedDB.databases().then(
    (dbs) => dbs.map((d) => d.name ?? '').filter(Boolean),
    () => [],
  );
  return {
    url: location.href,
    title: document.querySelector('title') === null ? null : document.title,
    lang: document.documentElement.getAttribute('lang'),
    metas,
    links,
    headings,
    anchors,
    jsonLd,
    images,
    inlineScripts,
    scriptSrcs,
    bodyText: text((document.body as HTMLElement | null)?.innerText, 20000),
    viewportHeight: window.innerHeight,
    localStorage: storage(localStorage),
    sessionStorage: storage(sessionStorage),
    indexedDb,
    globals,
  };
}
