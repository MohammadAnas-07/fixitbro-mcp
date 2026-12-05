import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runInit, type InitDeps, type InitOptions } from './init.js';

let root: string;
let lines: string[];

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'fixitbro-init-')));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { dev: 'vite' } }));
  lines = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function deps(over: Partial<InitDeps> = {}): InitDeps {
  return {
    cwd: root,
    ask: null,
    out: (line) => lines.push(line),
    claudePath: '/bin/claude',
    run: vi.fn(() => Promise.resolve({ code: 1, stdout: '', stderr: '' })),
    launch: { command: 'node', args: ['/opt/fixitbro/dist/fixitbro.js'] },
    chromiumInstalled: () => true,
    installChromium: () => Promise.resolve(true),
    home: '/home/u',
    platform: 'linux',
    appData: undefined,
    ...over,
  };
}

const opts = (over: Partial<InitOptions> = {}): InitOptions => ({
  yes: true,
  print: false,
  target: undefined,
  client: 'claude-code',
  ...over,
});

describe('runInit', () => {
  it.each(['https://example.com', 'http://192.168.1.5:3000', 'http://localhost.evil.com'])(
    'refuses non-local target %s and registers nothing',
    async (target) => {
      const d = deps();
      expect(await runInit(opts({ target }), d)).toBe(1);
      expect(lines.join('\n')).toContain(`Refusing ${target}`);
      expect(d.run).not.toHaveBeenCalled();
    },
  );

  it('--print shows the command and JSON and runs nothing', async () => {
    const d = deps();
    expect(await runInit(opts({ print: true }), d)).toBe(0);
    expect(d.run).not.toHaveBeenCalled();
    const json = {
      type: 'stdio',
      command: 'node',
      args: ['/opt/fixitbro/dist/fixitbro.js'],
      env: { PROJECT_ROOT: root, TARGET_URL: 'http://localhost:5173' },
    };
    expect(lines).toContain(`claude mcp add-json fixitbro '${JSON.stringify(json)}'`);
    expect(lines).toContain(`JSON: ${JSON.stringify(json)}`);
    // --yes keeps the opt-in dev command off.
    expect(lines.join('\n')).not.toContain('DEV_COMMAND');
    expect(lines.slice(-3).map((l) => l.split(':')[0])).toEqual(['Set up', 'Open', 'Remove']);
  });

  it('registers with claude mcp add-json as an args array in the project folder', async () => {
    // `mcp get` says not registered yet; `mcp add-json` succeeds.
    const run = vi.fn((_: string, args: string[]) =>
      Promise.resolve({ code: args[1] === 'get' ? 1 : 0, stdout: '', stderr: '' }),
    );
    const d = deps({ run });
    expect(await runInit(opts(), d)).toBe(0);
    expect(d.run).toHaveBeenLastCalledWith(
      '/bin/claude',
      [
        'mcp',
        'add-json',
        'fixitbro',
        expect.stringContaining('"TARGET_URL":"http://localhost:5173"'),
      ],
      { cwd: root },
    );
  });

  it('other clients: prints the snippet and its path, writes nothing', async () => {
    const d = deps();
    expect(await runInit(opts({ client: 'cursor' }), d)).toBe(0);
    expect(d.run).not.toHaveBeenCalled();
    expect(lines.join('\n')).toContain(join(root, '.cursor', 'mcp.json'));
    expect(lines.join('\n')).toContain('"mcpServers"');
  });
});
