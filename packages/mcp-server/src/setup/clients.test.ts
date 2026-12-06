import { describe, expect, it } from 'vitest';
import {
  claudeAddCommandLine,
  detectShell,
  isNpxCachePath,
  launchCommand,
  type ServerEntry,
} from './clients.js';

const entry = (root: string): ServerEntry => ({
  command: 'node',
  args: [`${root}\\dist\\fixitbro.js`],
  env: { PROJECT_ROOT: root, TARGET_URL: 'http://localhost:5173' },
});
const json = (root: string): string => JSON.stringify({ type: 'stdio', ...entry(root) });

/** How claude.exe / node (MSVCRT rules) split one double-quoted argument. */
function msvcrtArg(quoted: string): string {
  expect(quoted.startsWith('"') && quoted.endsWith('"')).toBe(true);
  return quoted.slice(1, -1).replace(/(\\*)\\"/g, (_, b: string) => `${b.slice(b.length / 2)}"`);
}

describe('claudeAddCommandLine', () => {
  const root = "C:\\My Apps\\Bob's app";

  it('bash: single-quoted, apostrophes closed and escaped', () => {
    const line = claudeAddCommandLine(entry(root), 'bash');
    expect(line).toBe(`claude mcp add-json fixitbro '${json(root).replace(/'/g, `'\\''`)}'`);
  });

  it('cmd: one double-quoted argument that claude parses back to the JSON', () => {
    const line = claudeAddCommandLine(entry(root), 'cmd');
    const prefix = 'claude mcp add-json fixitbro ';
    expect(line.startsWith(prefix)).toBe(true);
    expect(msvcrtArg(line.slice(prefix.length))).toBe(json(root));
    // Spaces stay inside the quotes: no bare space after the prefix.
    expect(line.slice(prefix.length)).toMatch(/^"\{\\"type\\":/);
  });

  it('powershell: runs the cmd line through cmd /c in a single-quoted string', () => {
    const line = claudeAddCommandLine(entry(root), 'powershell');
    const cmd = claudeAddCommandLine(entry(root), 'cmd');
    expect(line).toBe(`cmd /c '${cmd.replace(/'/g, "''")}'`);
    expect(line).toContain("Bob''s app");
  });

  it('cmd: doubles backslashes that end up before a quote', () => {
    const line = claudeAddCommandLine({ command: 'C:\\\\x\\\\', args: [], env: {} }, 'cmd');
    const arg = line.slice('claude mcp add-json fixitbro '.length);
    expect(JSON.parse(msvcrtArg(arg))).toMatchObject({ command: 'C:\\\\x\\\\' });
  });
});

describe('detectShell', () => {
  it('is bash off Windows', () => {
    expect(detectShell('linux', {})).toBe('bash');
    expect(detectShell('darwin', {})).toBe('bash');
  });
  it('is bash in Git Bash / MSYS on Windows', () => {
    expect(detectShell('win32', { MSYSTEM: 'MINGW64' })).toBe('bash');
  });
  it('defaults to powershell on Windows', () => {
    expect(detectShell('win32', {})).toBe('powershell');
  });
});

describe('isNpxCachePath', () => {
  it.each([
    'C:\\Users\\bob\\AppData\\Local\\npm-cache\\_npx\\abc123\\node_modules\\fixitbro\\dist\\fixitbro.js',
    'C:\\Users\\bob\\AppData\\Local\\npm-cache\\x\\fixitbro.js',
    '/home/bob/.npm/_npx/abc123/node_modules/fixitbro/dist/fixitbro.js',
    '/home/bob/.cache/npm-cache/x/fixitbro.js',
  ])('cache: %s', (p) => {
    expect(isNpxCachePath(p)).toBe(true);
  });

  it.each([
    'C:\\Users\\bob\\AppData\\Roaming\\npm\\node_modules\\fixitbro\\dist\\fixitbro.js',
    '/usr/local/lib/node_modules/fixitbro/dist/fixitbro.js',
    '/home/bob/app/node_modules/fixitbro/dist/fixitbro.js',
    '/home/bob/my_npx_tools/fixitbro.js',
  ])('stable: %s', (p) => {
    expect(isNpxCachePath(p)).toBe(false);
  });
});

describe('launchCommand', () => {
  const cached = '/home/bob/.npm/_npx/abc/node_modules/fixitbro/dist/fixitbro.js';
  const stable = '/usr/lib/node_modules/fixitbro/dist/fixitbro.js';

  it('npx cache on POSIX: pinned npx serve, no cache path', () => {
    expect(launchCommand(cached, '0.2.2', 'linux', '/usr/bin/node')).toEqual({
      command: 'npx',
      args: ['-y', 'fixitbro@0.2.2', 'serve'],
      cached: true,
    });
  });

  it('npx cache on Windows: cmd /c npx', () => {
    const win = 'C:\\Users\\bob\\AppData\\Local\\npm-cache\\_npx\\abc\\fixitbro.js';
    expect(launchCommand(win, '0.2.2', 'win32', 'C:\\node.exe')).toEqual({
      command: 'cmd',
      args: ['/c', 'npx', '-y', 'fixitbro@0.2.2', 'serve'],
      cached: true,
    });
  });

  it('stable path: node + that path', () => {
    expect(launchCommand(stable, '0.2.2', 'linux', '/usr/bin/node')).toEqual({
      command: '/usr/bin/node',
      args: [stable],
      cached: false,
    });
  });
});
