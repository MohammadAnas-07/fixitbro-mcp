import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';
import { redact, redactValue } from './redact.js';

// Fake secrets are assembled at runtime so no realistic secret is ever committed.
const fill = (n: number, chars = 'FAKEx7') => chars.repeat(Math.ceil(n / chars.length)).slice(0, n);
const fake = {
  stripe: ['sk', 'live', fill(24)].join('_'),
  openai: `sk-${fill(40)}`,
  github: `ghp_${fill(36)}`,
  aws: `AKIA${fill(16, 'FAKE7')}`,
  jwt: ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJmYWtlIn0', fill(30)].join('.'),
  bearer: fill(32),
  password: 'hunter2-fake',
  cookie: fill(28),
  hex: 'deadbeef'.repeat(5),
  base64: `${fill(48, 'Ab3+')}==`,
  urlPass: 'Fake-Pass-123',
  pem: (() => {
    const label = ['RSA', 'PRIVATE', 'KEY'].join(' ');
    return [`-----BEGIN ${label}-----`, fill(60), `-----END ${label}-----`].join('\n');
  })(),
};

const cases: [string, string, string][] = [
  ['stripe key', `key ${fake.stripe} used`, fake.stripe],
  ['openai key', `using ${fake.openai}`, fake.openai],
  ['github token', `token=${fake.github}`, fake.github],
  ['aws key', `aws ${fake.aws}`, fake.aws],
  ['jwt', `jwt ${fake.jwt}`, fake.jwt],
  ['bearer token', `Authorization: Bearer ${fake.bearer}`, fake.bearer],
  ['password assignment', `password=${fake.password}`, fake.password],
  ['json password', `{"password": "${fake.password}"}`, fake.password],
  ['.env line', `DB_PASSWORD=${fake.password}`, fake.password],
  ['.env api key', `MY_API_KEY="${fake.password}"`, fake.password],
  ['cookie header', `Cookie: sid=${fake.cookie}; theme=dark`, fake.cookie],
  ['set-cookie header', `Set-Cookie: session=${fake.cookie}; HttpOnly`, fake.cookie],
  ['url credentials', `postgres://app:${fake.urlPass}@localhost:5432/db`, fake.urlPass],
  ['long hex', `sig ${fake.hex}`, fake.hex],
  ['long base64', `blob ${fake.base64}`, fake.base64],
  ['private key', fake.pem, fill(60)],
];

describe('redact', () => {
  it.each(cases)('masks %s', (_name, input, secret) => {
    const out = redact(input);
    expect(out).not.toContain(secret);
  });

  it('keeps a short prefix and suffix of long secrets', () => {
    expect(redact(fake.stripe)).toBe(`sk_l****${fake.stripe.slice(-4)}`);
  });

  it('leaves normal text, ports and file paths alone', () => {
    const text =
      'GET /api/users 500 at C:/Users/dev/projects/my-app/src/components/UserList.tsx:42';
    expect(redact(text)).toBe(text);
    expect(redact('PORT=4310 LOG_LEVEL=info')).toBe('PORT=4310 LOG_LEVEL=info');
  });

  it('masks URL credentials of any length (a long lowercase passphrase too)', () => {
    const pass = 'correct-horse-battery-staple-'.repeat(12); // 348 chars, no token shape.
    const user = 'u'.repeat(300);
    for (const url of [`https://me:${pass}@localhost/`, `https://${user}:${pass}@localhost/`]) {
      const out = redact(url);
      expect(out).not.toContain(pass.slice(10, 60));
      expect(out).toMatch(/@localhost\/$/);
    }
  });

  it('masks the value of an overlong sensitive name (over 100 chars)', () => {
    const name = `${'x'.repeat(120)}_password`;
    for (const line of [
      `${name}=hunter2`,
      `"${name}": "hunter2"`,
      `${'y'.repeat(150)}${name}: hunter2`,
    ]) {
      expect(redact(line)).not.toContain('hunter2');
    }
    expect(redact(`${'x'.repeat(150)}=visible`)).toContain('visible'); // Not a sensitive name.
  });

  it('is stable when run twice', () => {
    const once = redact(cases.map(([, input]) => input).join('\n'));
    expect(redact(once)).toBe(once);
  });
});

describe('redact: masks the captured secret, not an earlier copy of it', () => {
  it.each([
    ['postgres://postgres:postgres@localhost/db', 'postgres://postgres:[REDACTED]@localhost/db'],
    ['mysql://admin:admin@127.0.0.1/app', 'mysql://admin:[REDACTED]@127.0.0.1/app'],
    ['password=pass', 'password=[REDACTED]'],
    ['secret=secret', 'secret=[REDACTED]'],
  ])('%s', (input, expected) => {
    expect(redact(input)).toBe(expected);
  });

  it.each([
    'redis://:FAKE_REDIS_PW_1@localhost:6379',
    'Authorization: Token FAKE_TOKEN_VALUE_123',
    'DB_PASS=FAKE_DB_PASS_VALUE',
    '{"pass":"FAKE_PASS_VALUE"}',
    `hf_FAKEHUGGINGFACEtoken0123456789ab`,
  ])('hides %s', (input) => {
    expect(redact(input)).not.toMatch(
      /FAKE_REDIS_PW_1|FAKE_TOKEN_VALUE_123|FAKE_DB_PASS_VALUE|FAKE_PASS_VALUE|FAKEHUGGINGFACE/,
    );
  });
});

describe('redactValue', () => {
  it('masks sensitive keys and nested strings', () => {
    const out = JSON.stringify(
      redactValue({
        user: 'dev',
        password: fake.password,
        headers: { authorization: `Bearer ${fake.bearer}`, accept: 'text/html' },
        list: [`note ${fake.github}`],
      }),
    );
    for (const secret of [fake.password, fake.bearer, fake.github]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain('"user":"dev"');
    expect(out).toContain('"accept":"text/html"');
  });

  it('keeps sha256 file hashes under hash keys, but not elsewhere', () => {
    const hash = 'ab'.repeat(32);
    expect(redactValue({ before: hash, after: hash, note: hash })).toEqual({
      before: hash,
      after: hash,
      note: redact(hash),
    });
    const leak = 'api_key=FAKE_API_KEY_EXAMPLE_123456';
    expect(redactValue({ before: leak })).toEqual({ before: redact(leak) });
    expect(redact(leak)).not.toBe(leak);
  });

  it('redacts error messages', () => {
    const out = JSON.stringify(redactValue(new Error(`failed with ${fake.openai}`)));
    expect(out).not.toContain(fake.openai);
  });
});

describe('createLogger', () => {
  it('writes redacted JSON lines and respects the level', () => {
    const lines: string[] = [];
    const log = createLogger({ level: 'info', write: (line) => lines.push(line) });

    log.debug('hidden');
    log.info(`connecting with ${fake.stripe}`, { token: fake.github, cookie: fake.cookie });
    log.error('boom', { err: new Error(`bad key ${fake.aws}`) });

    expect(lines).toHaveLength(2);
    const output = lines.join('');
    for (const secret of Object.values(fake)) {
      expect(output).not.toContain(secret);
    }
    const first = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    expect(first).toMatchObject({ level: 'info' });
  });
});
