import { isLocalHostname, type Severity } from '@fixitbro/shared';
import { isBlockedByClient, isExternalHttpUrl } from '../browser/external.js';
import type { IssueDraft } from '../issues/build.js';
import { finding, isVendorUrl, shortUrl, type ScanContext, type Scanner } from './context.js';
import type { PageSnapshot } from './snapshot.js';

const SENSITIVE_COOKIE = /sess|sid|auth|token|jwt|login|remember|refresh|csrf|xsrf/i;
const LOCAL_URL = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?[^\s'"`)]*/g;

interface HeaderRule {
  key: string;
  severity: Severity;
  title: string;
  present: (h: Record<string, string>) => boolean;
  fixHint: string;
  prodRisk: string;
  /** Evidence text; default says the protection header is missing. */
  evidence?: (h: Record<string, string>) => string;
}

const HEADER_RULES: HeaderRule[] = [
  {
    key: 'csp',
    severity: 'medium',
    title: 'No Content-Security-Policy header',
    present: (h) => 'content-security-policy' in h,
    fixHint: "Send a Content-Security-Policy (start with default-src 'self') from the server.",
    prodRisk: 'Without CSP, one XSS bug lets injected scripts run with full access to the page.',
  },
  {
    key: 'nosniff',
    severity: 'low',
    title: 'X-Content-Type-Options is not nosniff',
    present: (h) => h['x-content-type-options']?.toLowerCase() === 'nosniff',
    fixHint: 'Send X-Content-Type-Options: nosniff.',
    prodRisk: 'Browsers may run an uploaded file as a script because they guess its type.',
  },
  {
    key: 'framing',
    severity: 'medium',
    title: 'Page can be framed by any site (no frame-ancestors / X-Frame-Options)',
    present: (h) =>
      'x-frame-options' in h || /frame-ancestors/i.test(h['content-security-policy'] ?? ''),
    fixHint: "Add frame-ancestors 'self' to the CSP (or X-Frame-Options: DENY).",
    prodRisk:
      'Another site can load your page invisibly and trick users into clicking (clickjacking).',
  },
  {
    key: 'referrer',
    severity: 'low',
    title: 'No Referrer-Policy header',
    present: (h) => 'referrer-policy' in h,
    fixHint: 'Send Referrer-Policy: strict-origin-when-cross-origin.',
    prodRisk:
      'Full URLs, including tokens in query strings, leak to other sites through the Referer header.',
  },
  {
    key: 'permissions',
    severity: 'low',
    title: 'No Permissions-Policy header',
    present: (h) => 'permissions-policy' in h,
    fixHint:
      'Send a Permissions-Policy that turns off features you do not use (camera, microphone, geolocation).',
    prodRisk: 'Embedded third-party content can ask for powerful browser features.',
  },
  {
    key: 'hsts',
    severity: 'low',
    title: 'No Strict-Transport-Security header',
    present: (h) => 'strict-transport-security' in h,
    fixHint:
      'Send Strict-Transport-Security from the HTTPS production server (not needed on localhost).',
    prodRisk:
      'On HTTPS in production, users can be downgraded to plain HTTP on first visit without HSTS.',
  },
  {
    key: 'powered_by',
    severity: 'low',
    title: 'X-Powered-By header reveals the server stack',
    present: (h) => !('x-powered-by' in h),
    fixHint: "Disable X-Powered-By (Express: app.disable('x-powered-by')).",
    prodRisk: 'Attackers learn the framework and can target its known vulnerabilities.',
    evidence: (h) => `Main document response sends X-Powered-By: ${h['x-powered-by'] ?? ''}`,
  },
];

/** Security headers of the main document, CORS, cookie flags, mixed content and hardcoded localhost URLs. */
export const headersScanner: Scanner = {
  name: 'headers',
  usesTarget: true,
  async scan(ctx: ScanContext): Promise<IssueDraft[]> {
    const snap = await ctx.page();
    const origin = ctx.fetch.origin;
    const doc = snap.document?.headers ?? (await ctx.fetch.get(ctx.targetUrl))?.headers ?? null;
    const out: IssueDraft[] = [];
    if (doc !== null) {
      const dev = await isDevServer(snap, ctx);
      for (const rule of HEADER_RULES) {
        if (!rule.present(doc)) out.push(headerFinding(rule, doc, dev));
      }
    }
    const all = snap.document === null ? snap.responses : [snap.document, ...snap.responses];
    const sameOrigin = [...new Set(all)].filter(
      (r) => URL.canParse(r.url) && new URL(r.url).origin === origin,
    );
    for (const r of sameOrigin) {
      const path = shortUrl(r.url, origin);
      out.push(...corsFindings(path, r.headers));
      for (const line of (r.headers['set-cookie'] ?? '').split('\n').filter(Boolean)) {
        out.push(...cookieFindings(line));
      }
      if (r.resourceType === 'script' && r.body !== null && !isVendorUrl(r.url)) {
        const local = localUrls(r.body);
        if (local.length > 0) out.push(localUrlFinding(path, local));
      }
    }
    out.push(...thirdPartyFindings(snap));
    if (new URL(ctx.targetUrl).protocol === 'https:') {
      const insecure = snap.responses.filter(
        (r) => r.url.startsWith('http:') && !isLocalHostname(new URL(r.url).hostname),
      );
      if (insecure.length > 0) out.push(mixedContent(insecure.map((r) => r.url)));
    }
    return out;
  },
};

/** One info finding per external origin the page loaded (or tried to load) from. */
function thirdPartyFindings(snap: PageSnapshot): IssueDraft[] {
  const byOrigin = new Map<string, { sample: string; count: number; blocked: number }>();
  const add = (url: string, blocked: boolean): void => {
    if (!isExternalHttpUrl(url)) return;
    const u = new URL(url);
    const seen = byOrigin.get(u.origin) ?? {
      sample: `${u.origin}${u.pathname}`,
      count: 0,
      blocked: 0,
    };
    seen.count += 1;
    if (blocked) seen.blocked += 1;
    byOrigin.set(u.origin, seen);
  };
  for (const r of snap.responses) add(r.url, false);
  for (const f of snap.failed) add(f.url, isBlockedByClient(f.error));
  return [...byOrigin].map(([origin, s]) =>
    finding('headers', {
      type: 'exposure',
      severity: 'info',
      key: `third_party|${origin}`,
      title: `Page loads from a third party: ${origin}`,
      evidence: `${String(s.count)} request(s), e.g. ${s.sample}${s.blocked > 0 ? ` (${String(s.blocked)} blocked by BLOCK_EXTERNAL)` : ''}`,
      details: { origin, requests: s.count, blocked: s.blocked },
      fixKind: 'manual',
      fixHint:
        'Check that you expect this service. Self-host it or set BLOCK_EXTERNAL=true to scan without it.',
      prodRisk: "Visitors' IP address and the page URL are sent to this third party.",
    }),
  );
}

const DEV_SERVER_NOTE = 'Dev server: set this in your production hosting or server code';
// Paths only a Vite, Next dev or webpack/CRA dev server serves.
const DEV_SERVER_PATHS = ['/@vite/client', '/_next/webpack-hmr', '/static/js/bundle.js'];

/** Dev servers do not send production headers, so a missing one says nothing about production. */
async function isDevServer(snap: PageSnapshot, ctx: ScanContext): Promise<boolean> {
  const urls = [...snap.responses, ...(snap.document ? [snap.document] : [])].map((r) => r.url);
  const scripts = [...urls, ...snap.dom.scriptSrcs];
  const loaded = scripts.some((u) => DEV_SERVER_PATHS.some((p) => u.includes(p)));
  if (loaded) return true;
  // vite preview answers every path with index.html, so require a script, not the SPA fallback.
  const probe = await ctx.fetch.get('/@vite/client');
  return probe?.status === 200 && /javascript/i.test(probe.headers['content-type'] ?? '');
}

function headerFinding(rule: HeaderRule, h: Record<string, string>, dev: boolean): IssueDraft {
  return finding('headers', {
    type: 'header',
    severity: dev ? 'low' : rule.severity,
    key: `header|${rule.key}`,
    title: rule.title,
    evidence: rule.evidence?.(h) ?? `Main document response has no ${rule.key} protection header.`,
    fixKind: 'assisted',
    fixHint: dev ? `${rule.fixHint} ${DEV_SERVER_NOTE}` : rule.fixHint,
    prodRisk: rule.prodRisk,
    details: dev ? { rule: rule.key, dev_server: true } : { rule: rule.key },
  });
}

function corsFindings(path: string, h: Record<string, string>): IssueDraft[] {
  if (h['access-control-allow-origin']?.trim() !== '*') return [];
  const withCredentials = h['access-control-allow-credentials']?.trim().toLowerCase() === 'true';
  const route = path.split('?')[0] ?? path;
  return [
    finding('headers', {
      type: 'header',
      severity: withCredentials ? 'high' : 'medium',
      key: `cors|${route}`,
      title: withCredentials
        ? `CORS allows any origin with credentials on ${route}`
        : `CORS allows any origin on ${route}`,
      evidence: `${route}: Access-Control-Allow-Origin: *${withCredentials ? ' with Allow-Credentials true' : ''}`,
      fixKind: 'assisted',
      fixHint:
        'Allow only your own front-end origins (an explicit list), never * for APIs that use cookies.',
      prodRisk: 'Any website a user visits can call this API and read the responses.',
      details: { path: route, with_creds: withCredentials },
    }),
  ];
}

function cookieFindings(setCookie: string): IssueDraft[] {
  const [pair = '', ...attrs] = setCookie.split(';').map((s) => s.trim());
  const name = pair.split('=')[0]?.trim() ?? '';
  if (name === '') return [];
  const has = (attr: string) => attrs.some((a) => a.toLowerCase().startsWith(attr));
  const sensitive = SENSITIVE_COOKIE.test(name);
  const out: IssueDraft[] = [];
  const add = (flag: string, severity: Severity, fixHint: string, prodRisk: string) => {
    out.push(
      finding('headers', {
        type: 'header',
        severity,
        key: `cookie|${name}|${flag}`,
        title: `Cookie "${name}" is set without ${flag}`,
        evidence: `Set-Cookie for "${name}" has attributes: ${attrs.map((a) => a.split('=')[0]).join(', ') || '(none)'}`,
        fixKind: 'assisted',
        fixHint,
        prodRisk,
        details: { name, flag },
      }),
    );
  };
  if (!has('httponly')) {
    add(
      'HttpOnly',
      sensitive ? 'high' : 'low',
      'Add HttpOnly so page scripts cannot read it.',
      'Any XSS can read the cookie and hijack the session.',
    );
  }
  if (!has('samesite')) {
    add(
      'SameSite',
      sensitive ? 'medium' : 'low',
      'Add SameSite=Lax (or Strict).',
      'Other sites can send requests that carry this cookie (CSRF).',
    );
  }
  if (!has('secure')) {
    add(
      'Secure',
      'low',
      'Add Secure in production (localhost is plain http, so it is only reported as low here).',
      'Without Secure, the cookie is sent over plain HTTP and can be sniffed on public networks.',
    );
  }
  return out;
}

function localUrls(body: string): string[] {
  return [...new Set([...body.matchAll(LOCAL_URL)].map((m) => m[0]))].slice(0, 5);
}

function localUrlFinding(path: string, urls: string[]): IssueDraft {
  return finding('headers', {
    type: 'dev_prod',
    severity: 'medium',
    key: `localhost_url|${path.split('?')[0] ?? path}`,
    title: `Hardcoded localhost URL in ${path.split('?')[0] ?? path}`,
    evidence: `${path}: ${urls.join(', ')}`,
    file: path.split('?')[0] ?? path,
    fixKind: 'assisted',
    fixHint: 'Use relative URLs or an environment variable for API origins.',
    prodRisk: 'In production these requests go to the user’s own machine and fail.',
    details: { count: urls.length },
  });
}

function mixedContent(urls: string[]): IssueDraft {
  return finding('headers', {
    type: 'header',
    severity: 'medium',
    key: 'mixed_content',
    title: 'HTTPS page loads resources over plain HTTP',
    evidence: urls.slice(0, 5).join(', '),
    fixKind: 'assisted',
    fixHint: 'Load every resource over https:// (or protocol-relative to the page).',
    prodRisk: 'Browsers block or warn on mixed content, and attackers can swap the HTTP resources.',
    details: { count: urls.length },
  });
}
