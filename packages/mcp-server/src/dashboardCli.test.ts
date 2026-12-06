import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, loadConfig, type Config } from '@fixitbro/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDashboardCli, type DashboardCliResult } from './dashboardCli.js';

describe('pnpm dashboard', () => {
  let root: string;
  let config: Config;
  const started: DashboardCliResult[] = [];
  const logger = createLogger({ level: 'error', write: () => undefined });

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-cli-')));
    // Closed port: the dashboard does not need the target to be up.
    config = loadConfig({ TARGET_URL: 'http://127.0.0.1:9/', PROJECT_ROOT: root });
  });

  afterEach(async () => {
    for (const r of started.splice(0)) await r.app?.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('starts the dashboard, prints the full link and opens it; a second run reuses it', async () => {
    const open = vi.fn();
    const lines: string[] = [];
    const first = await runDashboardCli(config, logger, open, (l) => lines.push(l));
    started.push(first);
    expect(first.reused).toBe(false);
    expect(first.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]{43}$/);
    expect(lines[0]).toContain(first.url);
    expect(open).toHaveBeenCalledWith(first.url);

    // The folder holding the token file ignores itself in git.
    expect(readFileSync(join(root, '.fixitbro', '.gitignore'), 'utf8')).toBe('*\n');

    // The token-bearing handoff file is private to the user.
    if (process.platform !== 'win32') {
      expect(statSync(join(root, '.fixitbro', 'dashboard.json')).mode & 0o777).toBe(0o600);
    }

    const second = await runDashboardCli(config, logger, null, () => undefined);
    expect(second).toMatchObject({ reused: true, url: first.url, app: null });

    // Same security as get_dashboard_url: no token -> 401, valid token -> 200.
    const { origin } = new URL(first.url);
    expect((await fetch(`${origin}/api/state`)).status).toBe(401);
    const token = new URL(first.url).hash.replace('#token=', '');
    expect(
      (await fetch(`${origin}/api/state`, { headers: { authorization: `Bearer ${token}` } }))
        .status,
    ).toBe(200);
  });

  it('ignores a stale or forged handoff file and starts a fresh dashboard', async () => {
    const dir = join(root, '.fixitbro');
    mkdirSync(dir);
    writeFileSync(
      join(dir, 'dashboard.json'),
      JSON.stringify({ url: 'http://evil.test/#token=abc', pid: 1 }),
    );
    const result = await runDashboardCli(config, logger, null, () => undefined);
    started.push(result);
    expect(result.reused).toBe(false);
    expect(result.url).toMatch(/^http:\/\/127\.0\.0\.1:/);
  });
});
