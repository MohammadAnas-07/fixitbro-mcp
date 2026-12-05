import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.js';
import { isLocalCdpUrl, isLocalTargetUrl } from './target.js';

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
      projectRoot: realpathSync.native(root),
      logLevel: 'info',
      browserMode: 'launch',
      cdpUrl: null,
      headless: true,
      devCommand: null,
      logFile: null,
      allowNetworkAudit: false,
      blockExternal: false,
      dashboardAutostart: false,
      verifyCommand: null,
      hmrSettleMs: 1500,
    });
  });

  it('splits VERIFY_COMMAND and reads HMR_SETTLE_MS', () => {
    const config = loadConfig({ ...base, VERIFY_COMMAND: 'pnpm typecheck', HMR_SETTLE_MS: '0' });
    expect(config.verifyCommand).toEqual(['pnpm', 'typecheck']);
    expect(config.hmrSettleMs).toBe(0);
    expect(() => loadConfig({ ...base, HMR_SETTLE_MS: '99999' })).toThrow(/HMR_SETTLE_MS/);
  });

  it.each([
    'git commit -am x',
    String.raw`C:\tools\git.exe status`,
    'pnpm install',
    'pnpm',
    'npm i left-pad',
    'yarn add x',
    'npx something',
    'pnpm typecheck && git push',
  ])('rejects VERIFY_COMMAND %j (git, installs, shell)', (line) => {
    expect(() => loadConfig({ ...base, VERIFY_COMMAND: line })).toThrow(/VERIFY_COMMAND/);
  });

  it.each(['pnpm typecheck', 'npm run build', 'node scripts/check.mjs', 'tsc --noEmit'])(
    'accepts VERIFY_COMMAND %j',
    (line) => {
      expect(() => loadConfig({ ...base, VERIFY_COMMAND: line })).not.toThrow();
    },
  );

  it('splits DEV_COMMAND into an args array without a shell', () => {
    const config = loadConfig({ ...base, DEV_COMMAND: `pnpm run dev -- --port 3000` });
    expect(config.devCommand).toEqual(['pnpm', 'run', 'dev', '--', '--port', '3000']);
  });

  it('keeps quoted Windows paths with spaces and parentheses as one arg', () => {
    const config = loadConfig({
      ...base,
      DEV_COMMAND: String.raw`"C:\Program Files (x86)\nodejs\npx.cmd" vite --host 127.0.0.1`,
    });
    expect(config.devCommand).toEqual([
      String.raw`C:\Program Files (x86)\nodejs\npx.cmd`,
      'vite',
      '--host',
      '127.0.0.1',
    ]);
  });

  it.each([
    'node server.js ; rm -rf /',
    'npm run dev && curl x',
    'npm run dev & calc',
    'npm run dev | tee log',
    'npm run dev > out.txt',
    'npm run dev < in.txt',
    'node `whoami`',
    'node $(whoami)',
    'node server.js (x)',
    'node server.js\ncalc',
  ])('rejects shell metacharacters in DEV_COMMAND: %s', (line) => {
    expect(() => loadConfig({ ...base, DEV_COMMAND: line })).toThrow(/DEV_COMMAND/);
  });

  it('accepts attach mode with a local CDP_URL', () => {
    const config = loadConfig({
      ...base,
      BROWSER_MODE: 'attach',
      CDP_URL: 'http://127.0.0.1:9222',
    });
    expect(config).toMatchObject({ browserMode: 'attach', cdpUrl: 'http://127.0.0.1:9222' });
  });

  it.each(['http://example.com:9222', 'ws://10.0.0.5:9222/devtools', 'file:///tmp/x'])(
    'rejects non-local CDP_URL %s',
    (url) => {
      expect(() => loadConfig({ ...base, BROWSER_MODE: 'attach', CDP_URL: url })).toThrow(
        /CDP_URL/,
      );
    },
  );

  it('BLOCK_EXTERNAL is off by default and only in launch mode', () => {
    expect(loadConfig({ ...base, BLOCK_EXTERNAL: 'true' }).blockExternal).toBe(true);
    expect(loadConfig({ ...base, BLOCK_EXTERNAL: 'false' }).blockExternal).toBe(false);
    expect(() => loadConfig({ ...base, BLOCK_EXTERNAL: 'yes' })).toThrow(/BLOCK_EXTERNAL/);
    // Attach mode drives the user's own Chrome: FixItBro must not block requests in their tabs.
    expect(() =>
      loadConfig({
        ...base,
        BROWSER_MODE: 'attach',
        CDP_URL: 'http://127.0.0.1:9222',
        BLOCK_EXTERNAL: 'true',
      }),
    ).toThrow(/BLOCK_EXTERNAL/);
  });

  it('requires CDP_URL in attach mode', () => {
    expect(() => loadConfig({ ...base, BROWSER_MODE: 'attach' })).toThrow(/CDP_URL is required/);
  });

  it('keeps LOG_FILE inside PROJECT_ROOT', () => {
    expect(() => loadConfig({ ...base, LOG_FILE: '../outside.log' })).toThrow(/LOG_FILE/);
    expect(loadConfig({ ...base, LOG_FILE: 'dev.log' }).logFile).toBe(
      join(realpathSync.native(root), 'dev.log'),
    );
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

  it('reads DASHBOARD_AUTOSTART and rejects other values', () => {
    expect(loadConfig({ ...base, DASHBOARD_AUTOSTART: 'true' }).dashboardAutostart).toBe(true);
    expect(() => loadConfig({ ...base, DASHBOARD_AUTOSTART: 'yes' })).toThrow(
      /DASHBOARD_AUTOSTART/,
    );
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

describe('isLocalCdpUrl', () => {
  it('accepts local http and ws endpoints only', () => {
    expect(isLocalCdpUrl('ws://127.0.0.1:9222/devtools/browser/abc')).toBe(true);
    expect(isLocalCdpUrl('http://localhost:9222')).toBe(true);
    expect(isLocalCdpUrl('ws://evil.com:9222')).toBe(false);
  });

  it('is not prototype-polluted by __proto__, constructor or prototype keys in env', () => {
    const env = JSON.parse(
      `{"__proto__":{"polluted":"yes"},"constructor":{"prototype":{"polluted":"yes"}},"prototype":"x","TARGET_URL":"http://localhost:3000","PROJECT_ROOT":${JSON.stringify(root)}}`,
    ) as NodeJS.ProcessEnv;
    const config = loadConfig(env);
    expect(config.targetUrl).toBe('http://localhost:3000');
    expect(Object.prototype).not.toHaveProperty('polluted');
    expect(Object.getPrototypeOf(config)).toBe(Object.prototype);
    expect((config as unknown as Record<string, unknown>).polluted).toBeUndefined();
  });
});
