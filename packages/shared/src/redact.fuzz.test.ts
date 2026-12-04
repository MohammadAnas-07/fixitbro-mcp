import { describe, expect, it } from 'vitest';
import { redact, redactValue } from './redact.js';

// Seeded PRNG (mulberry32) so a failure is reproducible from the printed seed.
function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const B64URL = `${ALNUM}-_`;
const HEX = '0123456789abcdef';

type Gen = (r: () => number) => string;
const pick = <T>(r: () => number, list: readonly T[]): T =>
  list[Math.floor(r() * list.length)] as T;
const str = (r: () => number, chars: string, n: number) =>
  Array.from({ length: n }, () => chars.charAt(Math.floor(r() * chars.length))).join('');
// Mixed case + digit, like real keys (the generic rule needs all three).
const mixed = (r: () => number, n: number) => `Ab1${str(r, ALNUM, n - 3)}`;

const SECRETS: Record<string, Gen> = {
  stripe: (r) => `${pick(r, ['sk', 'pk', 'rk'])}_${pick(r, ['live', 'test'])}_${mixed(r, 24)}`,
  openai: (r) => `sk-${mixed(r, 40)}`,
  github: (r) => `${pick(r, ['ghp', 'gho', 'ghs'])}_${mixed(r, 36)}`,
  aws: (r) => `AKIA${str(r, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 16)}`,
  google: (r) => `AIza${mixed(r, 35)}`,
  slack: (r) => `xoxb-${str(r, '0123456789', 12)}-${mixed(r, 24)}`,
  jwt: (r) => `eyJ${str(r, B64URL, 20)}.eyJ${str(r, B64URL, 30)}.${mixed(r, 43)}`,
  hex: (r) => str(r, HEX, 32 + Math.floor(r() * 32)),
  base64: (r) => `${mixed(r, 40 + Math.floor(r() * 40))}==`,
};

const NAMED: Gen = (r) => mixed(r, 12 + Math.floor(r() * 20));
const NAMES = ['password', 'API_KEY', 'client_secret', 'authToken', 'session_id', 'x-api-key'];

// How a value shows up in logs, URLs, JSON and .env files.
const CONTEXTS: ((s: string, r: () => number) => string)[] = [
  (s) => `Error: request failed with ${s} at handler`,
  (s) => `{"data":{"value":"${s}"}}`,
  (s) => `curl -H 'Authorization: Bearer ${s}' http://localhost:3000/api`,
  (s) => `GET /api?q=1&key=${s}&x=2`,
  (s) => `postgres://admin:${s}@127.0.0.1:5432/db`,
  (s, r) => `${pick(r, NAMES)}=${s}`,
  (s, r) => `"${pick(r, NAMES)}": "${s}",`,
  (s) => `\t${s}\n`,
  (s) => `[${s}]`,
];

const pem = (r: () => number) => {
  const label = `${pick(r, ['RSA ', 'EC ', 'OPENSSH ', ''])}${['PRIVATE', 'KEY'].join(' ')}`;
  const body = Array.from({ length: 3 + Math.floor(r() * 5) }, () => mixed(r, 64)).join('\n');
  return [`-----BEGIN ${label}-----`, body, `-----END ${label}-----`].join('\n');
};

describe('redactor fuzz', () => {
  const SEED = 20261204;
  const ROUNDS = 400;

  it('no raw known-format secret survives in any context', () => {
    const r = rng(SEED);
    for (let n = 0; n < ROUNDS; n++) {
      const [kind, gen] = pick(r, Object.entries(SECRETS));
      const secret = gen(r);
      const text = pick(r, CONTEXTS)(secret, r);
      expect(redact(text), `seed ${String(SEED)} round ${String(n)} ${kind}`).not.toContain(secret);
    }
  });

  it('no raw value of a sensitive name survives (name=value, JSON, headers, URL credentials)', () => {
    const r = rng(SEED + 1);
    for (let n = 0; n < ROUNDS; n++) {
      const secret = NAMED(r);
      const name = pick(r, NAMES);
      const text = pick(r, [
        `${name}=${secret}`,
        `"${name}": "${secret}"`,
        `${name}: ${secret}`,
        `http://user:${secret}@localhost:3000/`,
        `Authorization: Bearer ${secret}`,
      ]);
      expect(redact(text), `round ${String(n)}: ${text}`).not.toContain(secret);
    }
  });

  it('no PEM private-key body line survives', () => {
    const r = rng(SEED + 2);
    for (let n = 0; n < 100; n++) {
      const block = pem(r);
      const out = redact(`config loaded:\n${block}\ndone`);
      for (const line of block.split('\n').slice(1, -1)) expect(out).not.toContain(line);
    }
  });

  it('redactValue masks secrets nested in objects and arrays', () => {
    const r = rng(SEED + 3);
    for (let n = 0; n < 100; n++) {
      const secret = pick(r, Object.values(SECRETS))(r);
      const value = { a: [{ b: `x ${secret} y` }], [pick(r, NAMES)]: NAMED(r), note: 'ok' };
      const out = JSON.stringify(redactValue(value));
      expect(out).not.toContain(secret);
      expect(out).toContain('"note":"ok"');
    }
  });

  it('redacts 1 MB of mixed text quickly', () => {
    const r = rng(SEED + 4);
    const parts: string[] = [];
    while (parts.join('').length < 1_000_000)
      parts.push(pick(r, CONTEXTS)(SECRETS.jwt?.(r) ?? '', r));
    const t0 = performance.now();
    redact(parts.join(' '));
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe('redactor pathological input', () => {
  it.each([
    ['token + spaces', `token${' '.repeat(50_000)}`],
    ['dotted run', 'a.'.repeat(25_000)],
    ['dash run then =', `${'x-'.repeat(25_000)}=`],
    ['name run then =', `${'api_key_'.repeat(6000)}=`],
    ['url-like run', `${'a+'.repeat(20_000)}://`],
    ['colons', `x://${'a:'.repeat(20_000)}`],
    ['long url credentials, no @', `x://${'u'.repeat(50_000)}:${'p'.repeat(50_000)}`],
    ['many url starts', 'x://u:p'.repeat(15_000)],
    ['long name run, no =', `${'password_'.repeat(10_000)} `],
    ['many long names', `${'a'.repeat(120)}_token= `.repeat(500)],
    ['PEM start only', `-----BEGIN RSA ${['PRIVATE', 'KEY'].join(' ')}-----${'A'.repeat(50_000)}`],
  ])('%s runs under 100 ms', (_name, text) => {
    redact(text.slice(0, 1000)); // warm-up
    const t0 = performance.now();
    redact(text);
    expect(performance.now() - t0).toBeLessThan(100);
  });
});
