// Key detection shared by the browser and project secret scanners.
// Values are only ever matched here; callers report a rule id and a redacted snippet.

export type SecretClass =
  /** A private credential: must be rotated if exposed. */
  | 'secret'
  /** A session/user token (JWT, bearer): sensitive but not a server key. */
  | 'token'
  /** Meant to be public (publishable keys, anon JWTs). */
  | 'public'
  /** Restricted-by-config key (Google API keys): fine in a browser only when locked down. */
  | 'restricted';

export interface SecretMatch {
  rule: string;
  label: string;
  cls: SecretClass;
  value: string;
  index: number;
}

interface Rule {
  rule: string;
  label: string;
  cls: SecretClass;
  pattern: RegExp;
  /** Capture group holding the value (default: whole match). */
  group?: number;
}

const RULES: Rule[] = [
  {
    rule: 'private_key',
    label: 'Private key',
    cls: 'secret',
    pattern:
      /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----[\s\S]{20,}?-----END (?:[A-Z]+ )?PRIVATE KEY-----/g,
  },
  {
    rule: 'firebase_admin',
    label: 'Firebase/Google service account',
    cls: 'secret',
    pattern: /"type"\s*:\s*"service_account"[\s\S]{0,400}?"private_key(?:_id)?"/g,
  },
  {
    rule: 'stripe_secret',
    label: 'Stripe secret key',
    cls: 'secret',
    pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  },
  {
    rule: 'stripe_publishable',
    label: 'Stripe publishable key',
    cls: 'public',
    pattern: /\bpk_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  },
  {
    rule: 'aws_access_key',
    label: 'AWS access key id',
    cls: 'secret',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    rule: 'aws_secret_key',
    label: 'AWS secret access key',
    cls: 'secret',
    pattern: /aws_?secret_?(?:access_?)?key["'\s]*[:=]\s*["']?([A-Za-z0-9/+=]{40})\b/gi,
    group: 1,
  },
  {
    rule: 'anthropic_key',
    label: 'Anthropic API key',
    cls: 'secret',
    pattern: /\bsk-ant-[A-Za-z0-9_-]{20,}/g,
  },
  {
    rule: 'openai_key',
    label: 'OpenAI-style API key',
    cls: 'secret',
    pattern: /\bsk-(?!ant-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g,
  },
  {
    rule: 'github_token',
    label: 'GitHub token',
    cls: 'secret',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{40,})\b/g,
  },
  {
    rule: 'gitlab_token',
    label: 'GitLab token',
    cls: 'secret',
    pattern: /\bglpat-[A-Za-z0-9_-]{20,}/g,
  },
  {
    rule: 'slack_token',
    label: 'Slack token',
    cls: 'secret',
    pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  },
  {
    rule: 'google_api_key',
    label: 'Google API key',
    cls: 'restricted',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
  },
  {
    rule: 'jwt',
    label: 'JWT',
    cls: 'token',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  },
  {
    rule: 'bearer',
    label: 'Bearer token',
    cls: 'token',
    pattern: /\bBearer\s+([A-Za-z0-9._~+/-]{20,}=*)/g,
    group: 1,
  },
];

// Names that usually hold credentials; `public`/`publishable`/`anon` names are excluded by isPublicName.
const SECRET_NAME =
  /(?:secret|token|passw(?:or)?d|pwd|api[_-]?key|apikey|private[_-]?key|access[_-]?key|client[_-]?secret|credential|auth[_-]?key)/i;
const PUBLIC_NAME =
  /(?:^|_)(?:NEXT_PUBLIC|VITE|PUBLIC|REACT_APP|EXPO_PUBLIC|NUXT_PUBLIC)_|publishable|anon/i;

const GENERIC_ASSIGNMENT =
  /["']?([A-Za-z_$][\w$.-]{0,60})["']?\s*[:=]\s*["'`]([^"'`\s]{16,200})["'`]/g;

const PLACEHOLDER =
  /fake|example|sample|dummy|placeholder|changeme|change_me|your[_-]|xxxx|\*\*\*\*|redacted|<[^<>]+>|\$\{|process\.env|import\.meta|^test$|todo/i;

export function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value) || /^(.)\1+$/.test(value);
}

export function isPublicName(name: string): boolean {
  return PUBLIC_NAME.test(name);
}

export function looksSecretName(name: string): boolean {
  return SECRET_NAME.test(name) && !isPublicName(name);
}

/** Shannon entropy in bits per char. */
export function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / value.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** Random-looking: long, varied characters, mixes letters and digits. */
export function looksRandom(value: string): boolean {
  return (
    value.length >= 16 &&
    entropy(value) >= 3.5 &&
    /[A-Za-z]/.test(value) &&
    /\d/.test(value) &&
    !/^[a-z]+(?:[-_.][a-z]+)+$/i.test(value) &&
    !/^(?:https?:|\/|\.\/)/.test(value)
  );
}

/** JWT payload `role` (Supabase uses anon / service_role), or null. */
export function jwtRole(token: string): string | null {
  const payload = token.split('.')[1];
  if (payload === undefined) return null;
  try {
    const json: unknown = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (json !== null && typeof json === 'object' && 'role' in json) {
      const role = json.role;
      return typeof role === 'string' ? role : null;
    }
    return null;
  } catch {
    // Not a decodable JWT payload.
    return null;
  }
}

/** Known key formats in `text`. JWTs are classified by their role claim. */
export function findKeys(text: string): SecretMatch[] {
  const out: SecretMatch[] = [];
  for (const r of RULES) {
    for (const m of text.matchAll(r.pattern)) {
      const value = m[r.group ?? 0] ?? m[0];
      if (isPlaceholder(value)) continue;
      out.push({ ...classify(r, value), value, index: m.index });
    }
  }
  return out;
}

function classify(r: Rule, value: string): Pick<SecretMatch, 'rule' | 'label' | 'cls'> {
  if (r.rule !== 'jwt') return { rule: r.rule, label: r.label, cls: r.cls };
  const role = jwtRole(value);
  if (role === 'service_role') {
    return { rule: 'supabase_service_role', label: 'Supabase service_role key', cls: 'secret' };
  }
  if (role === 'anon') return { rule: 'supabase_anon', label: 'Supabase anon key', cls: 'public' };
  return { rule: r.rule, label: r.label, cls: r.cls };
}

/** `name = "random value"` pairs where the name suggests a credential and no known rule matched. */
export function findGenericSecrets(text: string): SecretMatch[] {
  const out: SecretMatch[] = [];
  for (const m of text.matchAll(GENERIC_ASSIGNMENT)) {
    const name = m[1] ?? '';
    const value = m[2] ?? '';
    if (!looksSecretName(name) || isPlaceholder(value) || !looksRandom(value)) continue;
    if (findKeys(value).length > 0) continue;
    out.push({
      rule: 'generic_secret',
      label: `Secret-like value in "${name}"`,
      cls: 'secret',
      value,
      index: m.index,
    });
  }
  return out;
}

/** 1-based line number of a character index. */
export function lineAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

/** The redaction-safe snippet around a match: the value itself is replaced by a short mask. */
export function maskedSnippet(text: string, match: SecretMatch, radius = 40): string {
  const start = Math.max(0, match.index - radius);
  const valueAt = text.indexOf(match.value, match.index);
  const end = Math.min(
    text.length,
    (valueAt < 0 ? match.index : valueAt) + match.value.length + radius,
  );
  return text
    .slice(start, end)
    .replaceAll(match.value, mask(match.value))
    .replace(/\s+/g, ' ')
    .trim();
}

export function mask(value: string): string {
  return value.length < 12 ? '[REDACTED]' : `${value.slice(0, 4)}****${value.slice(-2)}`;
}
