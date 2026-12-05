// Masks secrets before they reach logs, the store, the UI or MCP output.

const MASK = '****';
const KEEP = 4;
const MIN_PARTIAL = 24;

/** Long secrets keep a short prefix/suffix so they stay recognizable; short ones are fully hidden. */
export function mask(secret: string): string {
  if (secret.length < MIN_PARTIAL) return '[REDACTED]';
  return `${secret.slice(0, KEEP)}${MASK}${secret.slice(-KEEP)}`;
}

const SENSITIVE_WORD =
  'pass|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|auth|credential|session|cookie';
const SENSITIVE_NAME = `[A-Za-z0-9_.-]*(?:${SENSITIVE_WORD})[A-Za-z0-9_.-]*`;
const SENSITIVE_WORD_RE = new RegExp(SENSITIVE_WORD, 'i');

interface Rule {
  pattern: RegExp;
  /** Index of the capture group holding the secret; 0 = whole match. */
  group: number;
  /** Extra check on a match (kept out of the regex so it stays linear). */
  accept?: (groups: readonly unknown[], match: string) => boolean;
}

// Order matters: specific formats first, generic shapes last.
const RULES: Rule[] = [
  // -----BEGIN ... PRIVATE KEY----- blocks
  {
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    group: 0,
  },
  // JWT
  { pattern: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, group: 0 },
  // Authorization: Bearer / Basic / Token
  { pattern: /\b(?:Bearer|Basic|Token)\s+([A-Za-z0-9._~+/=-]{8,})/gi, group: 1 },
  // Well-known API key formats
  {
    pattern:
      /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}|\bsk-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bglpat-[A-Za-z0-9_-]{20,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{30,}|\bxox[abprs]-[A-Za-z0-9-]{10,}|\bhf_[A-Za-z0-9]{30,}/g,
    group: 0,
  },
  // Cookie / Set-Cookie header values
  { pattern: /\b(?:Set-)?Cookie\s*:\s*([^\r\n]+)/gi, group: 1 },
  // Credentials in URLs: scheme://user:password@host (user may be empty), any length. Each match
  // can start only right after a "://", and user and password are single runs ending at ':' and
  // '@', so it stays linear.
  {
    pattern: /(?<![a-z0-9+.-])[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]*:([^\s@/]+)@/gi,
    group: 1,
  },
  // name=value / "name": "value" / .env lines with a sensitive name. Only whole name runs are
  // tried (lookbehind), with a bounded keyword lookahead, so the scan stays linear.
  {
    pattern: new RegExp(
      `(?<![A-Za-z0-9_.-])(?=[A-Za-z0-9_.-]{0,100}?(?:${SENSITIVE_WORD}))[A-Za-z0-9_.-]{1,100}(?![A-Za-z0-9_.-])["']?\\s*[:=]\\s*["']?([^\\s"'&,;}]+)`,
      'gi',
    ),
    group: 1,
  },
  // The same for names over 100 chars: one try per name run (lookbehind), the keyword check is
  // done on the captured name, so it stays linear.
  {
    pattern: /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]{101,})["']?\s*[:=]\s*["']?([^\s"'&,;}]+)/g,
    group: 2,
    accept: (groups) => typeof groups[0] === 'string' && SENSITIVE_WORD_RE.test(groups[0]),
  },
  // Long hex (32+)
  { pattern: /\b[a-f0-9]{32,}\b/gi, group: 0 },
  // Long base64/base64url-like (40+, upper + lower + digit). '/' is left out so file paths survive.
  {
    pattern: /(?<![\w+-])[\w+-]{40,}={0,2}/g,
    group: 0,
    accept: (_groups, match) => /[A-Z]/.test(match) && /[a-z]/.test(match) && /\d/.test(match),
  },
];

// Values a previous rule already masked, or an auth scheme word left after masking its token.
const ALREADY_SAFE = /\*\*\*\*|^\[REDACTED\]$|^(?:Bearer|Basic|Token)$/i;

// 'd' gives each capture group's offset, so the secret is masked where it was captured, not at an
// earlier copy of the same text (postgres://postgres:postgres@...).
const INDEXED: Rule[] = RULES.map((rule) => ({
  ...rule,
  pattern: new RegExp(rule.pattern.source, `${rule.pattern.flags}d`),
}));

function applyRule(text: string, { pattern, group, accept }: Rule): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    const secret = m[group];
    const span = m.indices?.[group];
    if (secret === undefined || span === undefined || ALREADY_SAFE.test(secret)) continue;
    if (accept !== undefined && !accept(m.slice(1), m[0])) continue;
    out += text.slice(last, span[0]) + mask(secret);
    last = span[1];
  }
  return out + text.slice(last);
}

export function redact(text: string): string {
  return INDEXED.reduce(applyRule, text);
}

const SENSITIVE_KEY = new RegExp(`^${SENSITIVE_NAME}$`, 'i');

/** FixItBro's own file hashes (fix records): content digests, not secrets. */
const HASH_KEY = /^(?:before|after|baseHash|hash)$/;
const SHA256 = /^[a-f0-9]{64}$/;

/** Deep-redacts any value: strings by pattern, values under sensitive keys fully. */
export function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value instanceof Error) {
    return { name: value.name, message: redact(value.message), stack: redactValue(value.stack) };
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        SENSITIVE_KEY.test(key) && (typeof v === 'string' || typeof v === 'number')
          ? '[REDACTED]'
          : HASH_KEY.test(key) && typeof v === 'string' && SHA256.test(v)
            ? v
            : redactValue(v),
      ]),
    );
  }
  return value;
}
