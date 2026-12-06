import type { IssueDraft } from '../issues/build.js';
import { finding, shortUrl, type FindingInput, type ScanContext, type Scanner } from './context.js';
import type { FetchResult } from './fetcher.js';
import { devServer, type DevServer } from './snapshot.js';

/** Checks a dev server always fails by design; run against a production build instead. */
const DEV_SERVER_ONLY = new Set(['/package.json']);
const devNote = (dev: DevServer): string =>
  `exposure: ${dev.name} dev server detected. It always serves source maps and project files such as package.json, so those checks are skipped; run a scan against a production build (${dev.prodCommand}) to check them.`;

/** The only paths probed (plus `<loaded same-origin script>.map`). GET only, no fuzzing. */
export const PROBE_PATHS = [
  '/.env',
  '/.env.local',
  '/.env.production',
  '/.git/config',
  '/.git/HEAD',
  '/package.json',
  '/debug',
  '/admin',
  '/graphql?query=%7B__schema%7BqueryType%7Bname%7D%7D%7D',
  '/assets/',
  '/static/',
  '/uploads/',
  '/__fixitbro_probe_404',
] as const;

const MAX_MAPS = 20;
const NOT_FOUND_PROBE = '/__fixitbro_probe_404';
// Bounded, line-local quantifiers: unbounded `[^\n]*...[^\n)]*:\d+` backtracks quadratically.
const STACK_TRACE =
  /\n[ \t]+at [^\n(]{0,200}\(?(?:file:\/\/|\/|[A-Za-z]:\\)[^\n()]{0,300}:\d+:\d+\)?|Traceback \(most recent call last\)|\bat [\w$.<>]{1,200} \((?:\/|[A-Za-z]:\\)[^\n()]{1,300}:\d+:\d+\)/;
const DIR_LISTING = /<title>\s*(?:Index of|Directory listing|Listing of)\b|<h1>\s*Index of \//i;

type Check = (
  res: FetchResult,
  ctx: Probe,
) => Omit<FindingInput, 'type' | 'key' | 'evidence'> | null;

interface Probe {
  path: string;
  /** Body the server returns for unknown paths when it is an SPA fallback (200 + HTML), else null. */
  fallback: string | null;
}

const ok = (res: FetchResult) => res.status === 200 && res.body.length > 0;
const isFallback = (res: FetchResult, p: Probe) => p.fallback !== null && res.body === p.fallback;

const envCheck: Check = (res, p) =>
  ok(res) &&
  !isFallback(res, p) &&
  /^[ \t]*[A-Z_][A-Z0-9_]*[ \t]*=/m.test(res.body) &&
  !/<html/i.test(res.body)
    ? {
        severity: 'critical',
        title: `Environment file served at ${p.path}`,
        fixKind: 'manual',
        fixHint:
          'Rotate every key in this file first, then stop serving it (move it out of the public/static folder).',
        prodRisk: 'Anyone can download your keys and database passwords with one request.',
      }
    : null;

const CHECKS: Record<string, Check> = {
  '/.env': envCheck,
  '/.env.local': envCheck,
  '/.env.production': envCheck,
  '/.git/config': (res) =>
    ok(res) && /\[core\]/.test(res.body)
      ? {
          severity: 'high',
          title: 'Git config served at /.git/config',
          fixKind: 'manual',
          fixHint: 'Block /.git in the web server and deploy without the .git folder.',
          prodRisk:
            'Attackers can download the whole repository, including history and old secrets.',
        }
      : null,
  '/.git/HEAD': (res) =>
    ok(res) && /^ref: refs\//.test(res.body)
      ? {
          severity: 'high',
          title: 'Git metadata served at /.git/HEAD',
          fixKind: 'manual',
          fixHint: 'Block /.git in the web server and deploy without the .git folder.',
          prodRisk:
            'Attackers can download the whole repository, including history and old secrets.',
        }
      : null,
  '/package.json': (res, p) =>
    ok(res) && !isFallback(res, p) && /"(?:dependencies|name)"\s*:/.test(res.body)
      ? {
          severity: 'medium',
          title: 'package.json served publicly',
          fixKind: 'manual',
          fixHint: 'Serve only the build output folder, not the project root.',
          prodRisk: 'Exact dependency versions help attackers pick known exploits.',
        }
      : null,
  '/debug': (res, p) => openPage(res, p, '/debug'),
  '/admin': (res, p) => openPage(res, p, '/admin'),
  '/graphql?query=%7B__schema%7BqueryType%7Bname%7D%7D%7D': (res) =>
    ok(res) && /"__schema"\s*:/.test(res.body)
      ? {
          severity: 'medium',
          title: 'GraphQL introspection is enabled',
          fixKind: 'manual',
          fixHint: 'Disable introspection outside development.',
          prodRisk: 'The full API schema, including hidden fields and mutations, is public.',
        }
      : null,
};

function openPage(res: FetchResult, p: Probe, path: string): ReturnType<Check> {
  if (!ok(res) || isFallback(res, p)) return null;
  return {
    severity: 'medium',
    title: `${path} is reachable without login`,
    fixKind: 'manual',
    fixHint: `Remove ${path} from production builds or put it behind authentication.`,
    prodRisk: 'Debug and admin pages leak internals or give direct control to anyone.',
  };
}

/** GETs a fixed list of well-known leak paths and the source maps of loaded scripts on the target origin. */
export const exposureScanner: Scanner = {
  name: 'exposure',
  usesTarget: true,
  async scan(ctx: ScanContext): Promise<IssueDraft[]> {
    const notFound = await ctx.fetch.get(NOT_FOUND_PROBE);
    const fallback =
      notFound?.status === 200 && /<html/i.test(notFound.body) ? notFound.body : null;
    const results = await Promise.all(
      PROBE_PATHS.map(async (path) => ({ path, res: await ctx.fetch.get(path) })),
    );
    const dev = devServer(await ctx.page());
    if (dev !== null) ctx.notes.push(devNote(dev));
    const out: IssueDraft[] = [];
    for (const { path, res } of results) {
      if (res === null) continue;
      const probe = { path, fallback };
      const hit =
        dev !== null && DEV_SERVER_ONLY.has(path) ? null : (CHECKS[path]?.(res, probe) ?? null);
      if (hit !== null) out.push(make(path, res, hit));
      if (isListing(res)) out.push(make(`listing|${path}`, res, listingFinding(path)));
      if (res.status >= 400 && STACK_TRACE.test(res.body)) {
        out.push(make(`stack|${path}`, res, stackFinding(path, res.status)));
      }
    }
    if (dev === null) out.push(...(await sourceMaps(ctx)));
    return out;
  },
};

function isListing(res: FetchResult): boolean {
  return res.status === 200 && DIR_LISTING.test(res.body);
}

function listingFinding(path: string): ReturnType<Check> & object {
  return {
    severity: 'medium',
    title: `Directory listing enabled at ${path}`,
    fixKind: 'manual',
    fixHint: 'Turn off directory indexes in the static file server.',
    prodRisk:
      'Every file in the folder, including ones never linked, can be browsed and downloaded.',
  };
}

function stackFinding(path: string, status: number): ReturnType<Check> & object {
  return {
    severity: 'medium',
    title: `Error response leaks a stack trace (${String(status)} at ${path.split('?')[0] ?? path})`,
    fixKind: 'manual',
    fixHint: 'Return a generic error body in production; log the stack on the server only.',
    prodRisk: 'Stack traces reveal file paths, library versions and code structure to attackers.',
  };
}

function make(key: string, res: FetchResult, f: NonNullable<ReturnType<Check>>): IssueDraft {
  const path = new URL(res.url).pathname;
  return finding('exposure', {
    type: 'exposure',
    key,
    evidence: `GET ${path} -> ${String(res.status)} (${String(res.body.length)} bytes)`,
    ...f,
    details: { path, status: res.status },
  });
}

/** `.map` next to each loaded same-origin script, or the URL its sourceMappingURL comment names. */
async function sourceMaps(ctx: ScanContext): Promise<IssueDraft[]> {
  const snap = await ctx.page();
  const origin = ctx.fetch.origin;
  const scripts = snap.responses.filter(
    (r) => r.resourceType === 'script' && URL.canParse(r.url) && new URL(r.url).origin === origin,
  );
  const mapUrls = new Set<string>();
  for (const s of scripts.slice(0, MAX_MAPS)) {
    const named = /\/\/[#@] sourceMappingURL=([^\s'"]+)\s*$/m.exec(s.body ?? '')?.[1];
    const target =
      named !== undefined && !named.startsWith('data:')
        ? new URL(named, s.url)
        : new URL(`${s.url.split(/[?#]/)[0] ?? s.url}.map`);
    if (target.origin === origin) mapUrls.add(target.href);
  }
  const out: IssueDraft[] = [];
  for (const url of mapUrls) {
    const res = await ctx.fetch.get(url);
    if (res === null || res.status !== 200 || !/"mappings"\s*:/.test(res.body)) continue;
    const withSource = /"sourcesContent"\s*:\s*\[/.test(res.body);
    out.push(
      finding('exposure', {
        type: 'exposure',
        severity: 'medium',
        key: `sourcemap|${shortUrl(url, origin)}`,
        title: `Source map served: ${shortUrl(url, origin)}`,
        evidence: `GET ${shortUrl(url, origin)} -> 200${withSource ? ' (includes original source)' : ''}`,
        file: shortUrl(url, origin),
        fixKind: 'manual',
        fixHint:
          'Do not publish .map files in production builds (or upload them only to your error tracker).',
        prodRisk: 'Source maps hand out your original, readable source code.',
        details: { path: new URL(url).pathname, sources_included: withSource },
      }),
    );
  }
  return out;
}
