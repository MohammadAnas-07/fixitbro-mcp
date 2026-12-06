import { redact, type FixKind, type IssueType, type Severity } from '@fixitbro/shared';
import { fingerprint, type IssueDraft } from '../issues/build.js';
import type { LocalFetcher } from './fetcher.js';
import type { PageSnapshot } from './snapshot.js';

export type ScannerName =
  | 'browser_secrets'
  | 'project_secrets'
  | 'exposure'
  | 'headers'
  | 'seo'
  | 'assets'
  | 'dependencies'
  | 'prod_risk';

export interface CommandResult {
  /** null when the program could not start or timed out. */
  code: number | null;
  stdout: string;
}

/** Runs a program with an args array (no shell). Injected so tests never hit the network. */
export type CommandRunner = (
  program: string,
  args: string[],
  cwd: string,
) => Promise<CommandResult>;

/** Everything one scan run shares: one page snapshot and one response cache. */
export interface ScanContext {
  targetUrl: string;
  projectRoot: string;
  /** Loaded once per run on first use; scanners that do not need the browser never trigger it. */
  page: () => Promise<PageSnapshot>;
  fetch: LocalFetcher;
  /** Network audit allowed: config ALLOW_NETWORK_AUDIT=true AND the tool call passed confirm: true. */
  networkAudit: boolean;
  run: CommandRunner;
  /** Plain-text notes for the tool output (skipped checks, scanner failures). */
  notes: string[];
}

export interface Scanner {
  name: ScannerName;
  /** Talks to TARGET_URL (page or HTTP). False for scanners that only read project files. */
  usesTarget: boolean;
  scan: (ctx: ScanContext) => Promise<IssueDraft[]>;
}

export interface FindingInput {
  type: IssueType;
  severity: Severity;
  title: string;
  /** Stable identity inside the scanner (rule + location). Never the raw secret. */
  key: string;
  evidence: string;
  fixKind: FixKind;
  fixHint: string;
  prodRisk: string;
  file?: string | null;
  line?: number | null;
  details?: IssueDraft['details'];
}

/** Builds a redacted issue draft. The fingerprint depends only on scanner + key, so repeats dedupe. */
export function finding(scanner: ScannerName, f: FindingInput): IssueDraft {
  return {
    fingerprint: fingerprint(scanner, f.key),
    type: f.type,
    severity: f.severity,
    title: f.title,
    file: f.file ?? null,
    line: f.line ?? null,
    // rule: the key's first segment (e.g. "lazy" for "lazy|/hero.png"); fixers match on it.
    details: { scanner, rule: f.key.split('|')[0] ?? f.key, ...f.details },
    evidence: redact(f.evidence),
    fix_kind: f.fixKind,
    fix_hint: f.fixHint,
    prod_risk: f.prodRisk,
  };
}

export const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

/** Path + query of a same-origin URL, or the full URL otherwise. */
export function shortUrl(url: string, origin: string): string {
  if (!URL.canParse(url)) return url;
  const u = new URL(url);
  return u.origin === origin ? `${u.pathname}${u.search}` : `${u.origin}${u.pathname}`;
}

/** Scripts served by dev tooling or dependencies, not the app's own code. */
export function isVendorUrl(url: string): boolean {
  return /\/(?:node_modules|@vite|@react-refresh|@id\/|__vite|_next\/static\/chunks\/(?:webpack|framework|main|polyfills|turbopack-|%5Bturbopack%5D|\[turbopack\])|webpack-dev-server|sockjs-node)/.test(
    url,
  );
}
