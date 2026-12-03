import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';
import { isLocalTargetUrl } from './target.js';

const root = mkdtempSync(join(tmpdir(), 'fixitbro-config-'));
const file = join(root, 'not-a-dir.txt');
writeFileSync(file, 'x');
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const base = { TARGET_URL: 'http://localhost:3000', PROJECT_ROOT: root };

describe('loadConfig', () => {
  it('loads valid env with defaults and a real project root', () => {
    expect(loadConfig(base)).toEqual({
      port: 4310,
      dashboardPort: 4311,
      targetUrl: 'http://localhost:3000',
      projectRoot: realpathSync(root),
      logLevel: 'info',
    });
  });

  it('parses explicit ports and log level', () => {
    const config = loadConfig({
      ...base,
      PORT: '5000',
      DASHBOARD_PORT: '5001',
      LOG_LEVEL: 'debug',
    });
    expect(config).toMatchObject({ port: 5000, dashboardPort: 5001, logLevel: 'debug' });
  });

  it.each(['0', '65536', 'abc', '80.5', '-1', ''])('rejects port %j', (port) => {
    expect(() => loadConfig({ ...base, PORT: port })).toThrow(/PORT/);
  });

  it('rejects a missing or file PROJECT_ROOT', () => {
    expect(() => loadConfig({ ...base, PROJECT_ROOT: join(root, 'missing') })).toThrow(
      /PROJECT_ROOT must be an existing directory/,
    );
    expect(() => loadConfig({ ...base, PROJECT_ROOT: file })).toThrow(/PROJECT_ROOT/);
  });

  it('lists every problem in one ConfigError', () => {
    let error: unknown;
    try {
      loadConfig({ PORT: 'x', TARGET_URL: 'https://example.com' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const message = (error as ConfigError).message;
    expect(message).toMatch(/PORT/);
    expect(message).toMatch(/TARGET_URL/);
    expect(message).toMatch(/PROJECT_ROOT/);
  });
});

describe('isLocalTargetUrl', () => {
  it.each([
    'http://localhost:3000',
    'https://localhost',
    'http://127.0.0.1:8080/path',
    'http://[::1]:5173',
    'http://LOCALHOST:3000',
  ])('accepts %s', (url) => {
    expect(isLocalTargetUrl(url)).toBe(true);
  });

  it.each([
    'https://example.com',
    'http://localhost.evil.com',
    'http://localhost@evil.com',
    'http://user:pass@localhost:3000',
    'http://0.0.0.0:3000',
    'http://127.0.0.2',
    'http://[::2]',
    'file:///etc/passwd',
    'ftp://localhost',
    'localhost:3000',
    'not a url',
  ])('rejects %s', (url) => {
    expect(isLocalTargetUrl(url)).toBe(false);
  });
});
