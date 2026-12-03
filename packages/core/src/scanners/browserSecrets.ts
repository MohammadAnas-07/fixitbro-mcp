import type { IssueDraft } from '../issues/build.js';
import { finding, isVendorUrl, shortUrl, type ScanContext, type Scanner } from './context.js';
import {
  findGenericSecrets,
  findKeys,
  isPublicName,
  lineAt,
  maskedSnippet,
  type SecretMatch,
} from './secretPatterns.js';

const TOKEN_KEY = /token|jwt|auth|session|access|refresh|bearer|credential/i;
const ROTATE_HINT =
  'Rotate this key first, then move it server-side; never send it to the browser.';
const STORAGE_HINT =
  'Move to HttpOnly Secure SameSite cookie set by the server; do not keep the token in web storage.';

interface Source {
  /** Where it was seen, e.g. "localStorage", "bundle". */
  where: string;
  /** Stable location label, e.g. key name or script path. */
  name: string;
  text: string;
  /** Only known key formats (no generic name=value guessing): for third-party code. */
  keysOnly?: boolean;
  file?: string;
}

/** Secrets the browser can read: storage, cookies, IndexedDB names, globals, inline scripts, bundles, responses. */
export const browserSecretsScanner: Scanner = {
  name: 'browser_secrets',
  usesTarget: true,
  async scan(ctx: ScanContext): Promise<IssueDraft[]> {
    const snap = await ctx.page();
    const origin = new URL(ctx.targetUrl).origin;
    const sources: Source[] = [
      ...snap.dom.localStorage.map(([k, v]) => ({ where: 'localStorage', name: k, text: v })),
      ...snap.dom.sessionStorage.map(([k, v]) => ({ where: 'sessionStorage', name: k, text: v })),
      ...snap.cookies.map((c) => ({
        where: 'cookie',
        name: c.name,
        text: c.value,
        keysOnly: true,
      })),
      ...snap.dom.indexedDb.map((n) => ({
        where: 'IndexedDB name',
        name: n,
        text: n,
        keysOnly: true,
      })),
      ...snap.dom.globals.map(([k, v]) => ({ where: 'window global', name: k, text: `${k}=${v}` })),
      ...snap.dom.inlineScripts.map((t, i) => ({
        where: 'inline script',
        name: `#${String(i + 1)}`,
        text: t,
      })),
      ...snap.responses
        .filter((r) => r.body !== null && r.resourceType !== 'stylesheet')
        .map((r) => ({
          where: r.resourceType === 'script' ? 'JS bundle' : `${r.resourceType} response`,
          name: shortUrl(r.url, origin),
          text: r.body ?? '',
          keysOnly: isVendorUrl(r.url),
          file: r.resourceType === 'script' ? shortUrl(r.url, origin) : undefined,
        })),
    ];
    const out: IssueDraft[] = [];
    for (const src of sources) out.push(...scanSource(src));
    return out;
  },
};

function scanSource(src: Source): IssueDraft[] {
  const matches = [
    ...findKeys(src.text),
    ...(src.keysOnly === true ? [] : findGenericSecrets(src.text)),
  ];
  const out = matches.map((m) => fromMatch(src, m));
  const inStorage = src.where === 'localStorage' || src.where === 'sessionStorage';
  if (inStorage && TOKEN_KEY.test(src.name) && matches.length === 0 && src.text.length >= 16) {
    out.push(storedToken(src));
  }
  return out;
}

function fromMatch(src: Source, m: SecretMatch): IssueDraft {
  const evidence = `${src.where} ${src.name}: ${maskedSnippet(src.text, m)}`;
  const line = src.file === undefined ? null : lineAt(src.text, m.index);
  const base = {
    type: 'secret' as const,
    key: `${m.rule}|${src.where}|${src.name}`,
    evidence,
    file: src.file ?? null,
    line,
    details: { rule: m.rule, source: src.where, location: src.name },
  };
  if (m.cls === 'public' || (m.cls === 'token' && isPublicName(src.name))) {
    return finding('browser_secrets', {
      ...base,
      severity: 'info',
      title: `${m.label} in ${src.where} (public by design)`,
      fixKind: 'manual',
      fixHint:
        'No action needed if this is the public/publishable key; keep secret keys server-side.',
      prodRisk: 'None by itself; public keys are meant to ship to the browser.',
    });
  }
  if (m.cls === 'restricted') {
    return finding('browser_secrets', {
      ...base,
      severity: 'medium',
      title: `${m.label} in ${src.where}`,
      fixKind: 'manual',
      fixHint:
        'Restrict this key by HTTP referrer and to the APIs the page needs in the cloud console.',
      prodRisk: 'An unrestricted key can be copied and billed against your account.',
    });
  }
  if (m.cls === 'token') {
    const stored = src.where === 'localStorage' || src.where === 'sessionStorage';
    return finding('browser_secrets', {
      ...base,
      severity: stored ? 'high' : 'medium',
      title: `${m.label} readable by page scripts (${src.where} ${src.name})`,
      fixKind: stored ? 'assisted' : 'manual',
      fixHint: stored
        ? STORAGE_HINT
        : 'Do not embed user tokens in scripts or responses; keep them in HttpOnly cookies.',
      prodRisk: 'Any XSS or third-party script can read this token and take over the session.',
    });
  }
  return finding('browser_secrets', {
    ...base,
    severity: 'critical',
    title: `${m.label} exposed in ${src.where} (${src.name})`,
    fixKind: 'manual',
    fixHint: ROTATE_HINT,
    prodRisk: 'Anyone who opens the site can copy this key and use it as you.',
  });
}

function storedToken(src: Source): IssueDraft {
  return finding('browser_secrets', {
    type: 'secret',
    severity: 'high',
    key: `storage_token|${src.where}|${src.name}`,
    title: `Auth value kept in ${src.where} key "${src.name}"`,
    evidence: `${src.where} ${src.name}: [REDACTED] (${String(src.text.length)} chars)`,
    fixKind: 'assisted',
    fixHint: STORAGE_HINT,
    prodRisk: 'Any XSS or third-party script can read this token and take over the session.',
    details: { rule: 'storage_token', source: src.where, location: src.name },
  });
}
