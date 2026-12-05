import cp, { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './test-helpers.js';

/**
 * Privacy proof: every socket this process opens, every program it starts and every request the
 * scan browser makes during a full session, recorded by spies on Node's net/child_process modules
 * and on the browser context. Only loopback hosts are allowed; the npm registry audit only runs
 * when it is opted into twice (ALLOW_NETWORK_AUDIT=true and confirm: true).
 */
const sockets: string[] = [];
const spawned: string[] = [];
const browserRequests: string[] = [];

const LOOPBACK = /^(localhost|127\.0\.0\.1|::1|\[::1\])$/;

type Connect = (this: Socket, ...args: unknown[]) => Socket;
const realConnect = Reflect.get(Socket.prototype, 'connect') as Connect;
const originalSpawn = cp.spawn;
const realSpawn = originalSpawn.bind(cp);

function target(args: unknown[]): string {
  const first: unknown = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
  if (typeof first === 'number')
    return `${typeof args[1] === 'string' ? args[1] : 'localhost'}:${String(first)}`;
  if (typeof first === 'string') return `pipe:${first}`;
  const o = (first ?? {}) as { host?: string; port?: number; path?: string };
  if (o.path !== undefined) return `pipe:${o.path}`;
  return `${o.host ?? 'localhost'}:${String(o.port)}`;
}

let h: Harness;

/** Hash of every file under .git: any write by FixItBro (index, refs, objects, config) changes it. */
function gitTreeHash(root: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = join(dir, e.name);
      hash.update(p);
      if (e.isDirectory()) walk(p);
      else hash.update(readFileSync(p));
    }
  };
  walk(join(root, '.git'));
  return hash.digest('hex');
}
let gitBefore = '';

beforeAll(async () => {
  (Socket.prototype as unknown as { connect: Connect }).connect = function (...args) {
    sockets.push(target(args));
    return realConnect.apply(this, args);
  };
  (cp as { spawn: unknown }).spawn = (...args: Parameters<typeof realSpawn>) => {
    const argv: readonly string[] = Array.isArray(args[1]) ? args[1] : [];
    spawned.push([args[0], ...argv].join(' '));
    return realSpawn(...args);
  };
  h = await startHarness('broken-app');
  // A real git repo with one commit, so a git write by any tool would be visible.
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: h.root,
      stdio: 'ignore',
    });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'init', '--no-verify');
  gitBefore = gitTreeHash(h.root);
}, 60_000);

afterAll(async () => {
  await h.close();
  (Socket.prototype as unknown as { connect: Connect }).connect = realConnect;
  (cp as { spawn: unknown }).spawn = originalSpawn;
});

describe('no outbound traffic', () => {
  it('a full session talks to loopback only, and starts no network tools', async () => {
    await h.call('get_console_errors', { reload: true });
    // The scan browser's own page: record every request it makes from here on.
    const driver = (h.app.session as unknown as { driver: { currentPage(): Page } }).driver;
    driver
      .currentPage()
      .context()
      .on('request', (r) => browserRequests.push(r.url()));

    for (const [name, args] of [
      ['run_full_scan', {}],
      ['scan_dependencies', {}],
      ['scan_dependencies', { confirm: true }], // Still no audit: ALLOW_NETWORK_AUDIT is not set.
      ['fix_all', { confirm: true }],
      ['get_server_logs', {}],
    ] as const) {
      const res = await h.call(name, args);
      expect(res.isError, `${name}: ${res.text}`).toBe(false);
    }
    const url = (await h.call('get_dashboard_url')).json as { url: string };
    const page = await fetch(url.url.replace(/#.*$/, ''));
    expect(page.status).toBeLessThan(500);

    const external = sockets.filter(
      (s) => !s.startsWith('pipe:') && !LOOPBACK.test(s.replace(/:\d+$|:undefined$/, '')),
    );
    expect(external).toEqual([]);
    expect(sockets.length).toBeGreaterThan(0); // The spy saw the scanner's local probes.
    expect(spawned.filter((c) => /\baudit\b/.test(c))).toEqual([]);
    // Git-write spy: only read-only `git ls-files` ran, and .git is byte-for-byte unchanged
    // after fix_all wrote files to the working tree.
    const gitCalls = spawned.filter((c) => /^(\S*[\\/])?git(\.exe)?\s/.test(c));
    expect(gitCalls.length).toBeGreaterThan(0);
    expect(gitCalls.filter((c) => !/\sls-files\b/.test(c))).toEqual([]);
    expect(gitTreeHash(h.root)).toBe(gitBefore);
    expect(browserRequests.length).toBeGreaterThan(0);
    expect(browserRequests.filter((u) => !LOOPBACK.test(new URL(u).hostname))).toEqual([]);
  }, 180_000);
});

interface Page {
  context(): { on(event: 'request', fn: (r: { url(): string }) => void): void };
}
