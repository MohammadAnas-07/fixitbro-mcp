import { redact } from '@fixitbro/shared';
import type { IssueDraft } from '../issues/build.js';
import { finding, isVendorUrl, shortUrl, type ScanContext, type Scanner } from './context.js';
import { isViteDevServer } from './snapshot.js';

const DEV_BANNER =
  /\b(?:development mode|dev(?:elopment)? build|NODE_ENV\s*[:=]\s*["']?development|this is a development (?:server|build)|not for production)\b/i;
const FRAMEWORK_DEV_WARNING =
  /^(?:Download the React DevTools|Warning: |\[Vue warn\]|You are running Vue in development mode|You are running a development build of React|\[HMR\]|\[vite\] connect)/;
/** Lines a dev server prints by design; only a finding when a production page prints them. */
const DEV_MODE_BANNER =
  /^(?:Download the React DevTools|You are running Vue in development mode|You are running a development build of React|\[HMR\]|\[vite\] connect)/;
const DATA_LOG =
  /[{[]\s*"?[\w$]+"?\s*:|\b(?:email|user(?:name|_?id)?|password|token|phone|address)\b\s*[:=]/i;
const DEBUGGER = /(?:^|[;{}\s])debugger\s*;/m;
const TEST_MARKER =
  /\b(?:TODO|FIXME|HACK|XXX)\b[^\n]{0,80}|\b(?:test|dummy|sample)[_-]?(?:api[_-]?)?key\s*[:=]\s*["'][^"']{4,}["']/gi;

/** Dev-mode leftovers that should not ship: banners, framework dev warnings, data logs, debugger, TODO/test keys. */
export const prodRiskScanner: Scanner = {
  name: 'prod_risk',
  usesTarget: true,
  async scan(ctx: ScanContext): Promise<IssueDraft[]> {
    const snap = await ctx.page();
    const origin = ctx.fetch.origin;
    const out: IssueDraft[] = [];
    const banner = DEV_BANNER.exec(snap.dom.bodyText);
    if (banner !== null) {
      out.push(
        finding('prod_risk', {
          type: 'dev_prod',
          severity: 'medium',
          key: 'dev_banner',
          title: 'Page shows a development-mode banner',
          evidence: redact(
            snap.dom.bodyText.slice(Math.max(0, banner.index - 40), banner.index + 80),
          ),
          fixKind: 'manual',
          fixHint: 'Build with NODE_ENV=production and remove dev-only banners.',
          prodRisk: 'Users see dev text, and dev builds are slower and leak internals.',
        }),
      );
    }
    const dev = isViteDevServer(snap);
    const devWarnings = snap.console.filter(
      (c) => FRAMEWORK_DEV_WARNING.test(c.text) && !(dev && DEV_MODE_BANNER.test(c.text)),
    );
    if (devWarnings.length > 0) {
      out.push(
        finding('prod_risk', {
          type: 'dev_prod',
          severity: 'low',
          key: 'framework_dev_warning',
          title: `Framework dev-mode warnings in console (${String(devWarnings.length)})`,
          evidence: redact(
            devWarnings
              .slice(0, 3)
              .map((c) => c.text.slice(0, 200))
              .join('\n'),
          ),
          fixKind: 'manual',
          fixHint:
            'Fix the warnings, and make sure production builds use the production framework bundle.',
          prodRisk: 'Dev bundles are larger and slower; the warnings often point at real bugs.',
        }),
      );
    }
    const dataLogs = snap.console.filter((c) => c.type === 'log' && DATA_LOG.test(c.text));
    if (dataLogs.length > 0) {
      out.push(
        finding('prod_risk', {
          type: 'dev_prod',
          severity: 'low',
          key: 'console_data_log',
          title: `console.log prints data-like content (${String(dataLogs.length)})`,
          evidence: redact(
            dataLogs
              .slice(0, 3)
              .map((c) => c.text.slice(0, 200))
              .join('\n'),
          ),
          fixKind: 'assisted',
          fixHint: 'Remove debug console.log calls or strip them in the production build.',
          prodRisk: 'User data shows up in any visitor’s DevTools and in browser extensions.',
        }),
      );
    }
    for (const r of snap.responses) {
      if (r.resourceType !== 'script' || r.body === null || isVendorUrl(r.url)) continue;
      if (!URL.canParse(r.url) || new URL(r.url).origin !== origin) continue;
      out.push(...scriptChecks(shortUrl(r.url, origin).split('?')[0] ?? r.url, r.body));
    }
    return out;
  },
};

function scriptChecks(path: string, body: string): IssueDraft[] {
  const out: IssueDraft[] = [];
  const dbg = DEBUGGER.exec(body);
  if (dbg !== null) {
    out.push(
      finding('prod_risk', {
        type: 'dev_prod',
        severity: 'medium',
        key: `debugger|${path}`,
        title: `debugger statement in ${path}`,
        evidence: `${path}:${String(lineOf(body, dbg.index))}: debugger;`,
        file: path,
        line: lineOf(body, dbg.index),
        // Autofix only when the served path maps to a project file (session probes the fixer);
        // a built bundle needs a source edit.
        fixKind: 'assisted',
        fixHint: 'Delete the debugger statement (or drop them at build time).',
        prodRisk: 'Pages freeze for anyone with DevTools open, and it signals unreviewed code.',
      }),
    );
  }
  const markers = [...body.matchAll(TEST_MARKER)].slice(0, 3);
  if (markers.length > 0) {
    const first = markers[0];
    out.push(
      finding('prod_risk', {
        type: 'dev_prod',
        severity: 'low',
        key: `todo|${path}`,
        title: `TODO or test values shipped in ${path}`,
        evidence: redact(markers.map((m) => m[0].trim()).join(' | ')),
        file: path,
        line: first === undefined ? null : lineOf(body, first.index),
        fixKind: 'manual',
        fixHint: 'Resolve TODOs and remove test keys before release.',
        prodRisk: 'Unfinished code paths and test credentials ship to real users.',
      }),
    );
  }
  return out;
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}
