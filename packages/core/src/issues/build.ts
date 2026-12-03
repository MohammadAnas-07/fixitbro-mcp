import { createHash } from 'node:crypto';
import {
  isLocalHostname,
  redact,
  type FixKind,
  type IssueType,
  type Severity,
} from '@fixitbro/shared';
import type {
  NetworkCause,
  RawConsoleEvent,
  RawEvent,
  RawNetworkEvent,
  RawServerError,
} from './raw.js';
import { firstMapped, type MapContext } from './stack.js';

/** Everything an Issue needs except identity, run and status. */
export interface IssueDraft {
  fingerprint: string;
  type: IssueType;
  severity: Severity;
  title: string;
  file: string | null;
  line: number | null;
  details: Record<string, string | number | boolean | null>;
  evidence: string;
  fix_kind: FixKind;
  fix_hint: string;
  prod_risk: string;
}

const MAX_TITLE = 300;

/** Converts a raw collector event into a redacted issue draft with a stable fingerprint. */
export function buildIssue(event: RawEvent, ctx: MapContext): IssueDraft {
  switch (event.source) {
    case 'console':
      return fromConsole(event, ctx);
    case 'network':
      return fromNetwork(event, ctx);
    case 'server_log':
      return fromServer(event, ctx);
  }
}

/** Groups drafts by fingerprint, keeping the first and counting repeats. */
export function dedupe(drafts: readonly IssueDraft[]): { draft: IssueDraft; count: number }[] {
  const byFp = new Map<string, { draft: IssueDraft; count: number }>();
  for (const draft of drafts) {
    const seen = byFp.get(draft.fingerprint);
    if (seen === undefined) byFp.set(draft.fingerprint, { draft, count: 1 });
    else seen.count += 1;
  }
  return [...byFp.values()];
}

const CONSOLE_SEVERITY: Record<RawConsoleEvent['kind'], Severity> = {
  uncaught_exception: 'high',
  unhandled_rejection: 'high',
  console_error: 'medium',
};

function fromConsole(e: RawConsoleEvent, ctx: MapContext): IssueDraft {
  const loc = firstMapped(e.frames, ctx);
  const message = clip(redact(e.message));
  return {
    fingerprint: fingerprint('console', e.kind, normalize(e.message), loc?.file ?? ''),
    type: 'console',
    severity: CONSOLE_SEVERITY[e.kind],
    title: message,
    file: loc?.file ?? null,
    line: loc?.line ?? null,
    details: { kind: e.kind, column: loc?.column ?? null },
    fix_kind: 'assisted',
    fix_hint: 'Call read_file_and_fix with this issue id for the code and a suggested change.',
    prod_risk: 'Users hit this error and the page may stop working for them.',
    evidence: redact(
      e.stack ??
        e.frames.map((f) => `at ${f.url}:${String(f.line)}:${String(f.column)}`).join('\n'),
    ),
  };
}

const NETWORK_SEVERITY: Record<NetworkCause, Severity> = {
  server_error: 'high',
  cors: 'high',
  connection_refused: 'high',
  not_found: 'medium',
  auth: 'medium',
  client_error: 'medium',
  timeout: 'medium',
  blocked: 'low',
  failed: 'medium',
};

function fromNetwork(e: RawNetworkEvent, ctx: MapContext): IssueDraft {
  const url = new URL(e.url);
  const sameOrigin = url.origin === ctx.targetOrigin;
  const path = sameOrigin ? url.pathname : `${url.origin}${url.pathname}`;
  const outcome = e.status === null ? e.cause : String(e.status);
  return {
    fingerprint: fingerprint('network', e.method, path, outcome),
    type: 'network',
    severity: NETWORK_SEVERITY[e.cause],
    title: clip(`${e.method} ${path} -> ${outcome}`),
    file: null,
    line: null,
    details: {
      method: e.method,
      path,
      url: e.url,
      status: e.status,
      cause: e.cause,
      resource_type: e.resourceType,
      error_text: e.errorText,
      same_origin: sameOrigin,
      external: !isLocalHostname(url.hostname),
    },
    fix_kind: 'manual',
    fix_hint: 'Check the request URL, the server route and its logs (get_server_logs).',
    prod_risk: 'The feature that depends on this request breaks for users.',
    evidence: redact(
      `${e.method} ${e.url} ${e.status === null ? (e.errorText ?? e.cause) : String(e.status)}`,
    ),
  };
}

const SERVER_SEVERITY: Record<RawServerError['kind'], Severity> = {
  port_in_use: 'critical',
  module_not_found: 'critical',
  exit_code: 'high',
  exception: 'high',
};

function fromServer(e: RawServerError, ctx: MapContext): IssueDraft {
  const loc = firstMapped(e.frames, ctx);
  const message = clip(redact(e.message));
  return {
    fingerprint: fingerprint('server_log', e.kind, normalize(e.message), loc?.file ?? ''),
    type: 'server_log',
    severity: SERVER_SEVERITY[e.kind],
    title: message,
    file: loc?.file ?? null,
    line: loc?.line ?? null,
    details: { kind: e.kind, column: loc?.column ?? null },
    fix_kind: 'assisted',
    fix_hint: 'Call read_file_and_fix with this issue id to see the failing server code.',
    prod_risk: 'The server fails the same way in production and requests return errors.',
    evidence: redact(e.stack),
  };
}

/** Drops volatile parts (numbers, hex ids, URLs' query strings) so the same bug keeps one fingerprint. */
function normalize(message: string): string {
  return (
    message
      .split('\n')[0]
      ?.replace(/\?[^\s'"]*/g, '?')
      .replace(/\b[0-9a-f]{8,}\b/gi, '#')
      .replace(/\d+/g, '#')
      .trim() ?? ''
  );
}

export function fingerprint(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16);
}

function clip(text: string): string {
  const first = text.split('\n')[0] ?? '';
  return first.length > MAX_TITLE ? `${first.slice(0, MAX_TITLE)}...` : first || '(empty message)';
}
