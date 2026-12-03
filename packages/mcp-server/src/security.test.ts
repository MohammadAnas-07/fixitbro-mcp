import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '@fixitbro/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './test-helpers.js';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});

afterAll(async () => {
  await h.close();
});

describe('tool input hardening', () => {
  it.each([
    ['get_server_logs', { DEV_COMMAND: 'node -e "process.exit(1)"' }],
    ['get_server_logs', { lines: 1000 }],
    ['get_server_logs', { lines: '5; ls' }],
    ['get_console_errors', { waitMs: -1 }],
    ['get_console_errors', { reload: 'true && curl evil' }],
    ['get_console_errors', { url: 'https://example.com' }],
    ['get_network_errors', { waitMs: 10_000_000 }],
    ['read_file_and_fix', { issueId: '../../etc/passwd' }],
    ['read_file_and_fix', { issueId: '; rm -rf /' }],
    ['read_file_and_fix', { path: '/etc/passwd' }],
    ['check_if_fixed', { issueId: '$(whoami)' }],
  ])('%s rejects %j', async (name, args) => {
    const res = await h.call(name, args);
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/^Invalid input/);
    // Short generic message: no stack traces leak to the client.
    expect(res.text).not.toMatch(/\n\s+at /);
  });

  it('never runs a DEV_COMMAND passed as tool input', async () => {
    await h.call('get_server_logs', { DEV_COMMAND: 'node -e "console.log(123456789)"' });
    const out = await h.call('get_server_logs', {});
    expect(out.text).not.toContain('123456789');
  });

  it('unknown issue ids return a short not-found message', async () => {
    const res = await h.call('read_file_and_fix', { issueId: randomUUID() });
    expect(res).toMatchObject({ isError: true, text: 'Issue not found.' });
  });

  it('refuses to read a tampered issue that points outside PROJECT_ROOT', async () => {
    const now = new Date().toISOString();
    const issue = {
      id: randomUUID(),
      run_id: randomUUID(),
      fingerprint: 'tampered',
      type: 'console' as const,
      severity: 'high' as const,
      title: 'tampered',
      file: '../../etc/passwd',
      line: 1,
      evidence_redacted: '',
      fix_kind: 'assisted' as const,
      fix_hint: 'Read the code.',
      prod_risk: 'Users see the error.',
      status: 'found' as const,
      count: 1,
      details: {},
      created_at: now,
      updated_at: now,
    };
    await h.app.session.store.putIssue(issue);
    const res = await h.call('read_file_and_fix', { issueId: issue.id });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/outside PROJECT_ROOT/);
    expect(res.text).not.toContain('root:');
  });

  it('stores nothing but redacted secrets in .fixitbro/', async () => {
    await h.call('get_console_errors', { reload: true, waitMs: 1000 });
    const dir = join(h.root, '.fixitbro');
    const files = walk(dir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      expect(readFileSync(file, 'utf8')).not.toContain('FAKE_API_KEY_EXAMPLE_123456');
    }
  });
});

describe('config boundary', () => {
  it.each(['https://example.com', 'http://192.168.1.10:3000', 'http://localhost.evil.com'])(
    'rejects non-local TARGET_URL %s',
    (url) => {
      expect(() => loadConfig({ TARGET_URL: url, PROJECT_ROOT: h.root })).toThrow(/TARGET_URL/);
    },
  );

  it.each(['ws://10.0.0.5:9222', 'http://example.com:9222', 'http://user:pw@localhost:9222'])(
    'rejects non-local CDP_URL %s',
    (url) => {
      expect(() =>
        loadConfig({
          TARGET_URL: 'http://localhost:3000',
          PROJECT_ROOT: h.root,
          BROWSER_MODE: 'attach',
          CDP_URL: url,
        }),
      ).toThrow(/CDP_URL/);
    },
  );
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
