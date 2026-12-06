import { join } from 'node:path';
import { z } from 'zod';

export const ClientSchema = z.enum(['claude-code', 'claude-desktop', 'cursor', 'vscode']);
export type Client = z.infer<typeof ClientSchema>;

export const ShellSchema = z.enum(['powershell', 'cmd', 'bash']);
export type Shell = z.infer<typeof ShellSchema>;

export const SERVER_NAME = 'fixitbro';

export interface ServerEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface Launch {
  command: string;
  args: string[];
  /** Chosen because the running script is in the npx cache. */
  cached: boolean;
}

/** True when the path is inside npm's npx cache (`_npx` folder or `npm-cache`), on any OS. */
export function isNpxCachePath(scriptPath: string): boolean {
  return /[\\/](_npx|npm-cache)[\\/]/.test(scriptPath);
}

/**
 * How an MCP client starts this server. From an npx cache the path is temporary and can be pruned,
 * so use npx with the pinned version; otherwise (global, local or tarball install) run this script
 * with this Node. `cached` says which one was chosen.
 */
export function launchCommand(
  scriptPath: string,
  version: string,
  platform: NodeJS.Platform,
  nodePath: string,
): Launch {
  if (isNpxCachePath(scriptPath)) {
    const npx = ['npx', '-y', `fixitbro@${version}`, 'serve'];
    // MCP clients spawn without a shell; on Windows npx is a .cmd shim that needs cmd.
    return platform === 'win32'
      ? { command: 'cmd', args: ['/c', ...npx], cached: true }
      : { command: 'npx', args: npx.slice(1), cached: true };
  }
  return { command: nodePath, args: [scriptPath], cached: false };
}

/** `claude mcp add-json` arguments. Passed as an array, never through a shell. */
export function claudeAddArgs(entry: ServerEntry): string[] {
  return ['mcp', 'add-json', SERVER_NAME, JSON.stringify({ type: 'stdio', ...entry })];
}

/** Git Bash / MSYS set MSYSTEM; any other Windows terminal is taken as PowerShell. */
export function detectShell(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): Shell {
  if (platform !== 'win32') return 'bash';
  return env.MSYSTEM === undefined ? 'powershell' : 'bash';
}

/**
 * Copy-paste form of claudeAddArgs for --print. cmd: one MSVCRT-quoted argument, which claude.exe
 * and node parse back exactly. PowerShell (5.1, and 7 calling claude.cmd) strips the inner quotes
 * of native arguments, so it hands the cmd line to cmd /c instead.
 */
export function claudeAddCommandLine(entry: ServerEntry, shell: Shell): string {
  const json = JSON.stringify({ type: 'stdio', ...entry });
  if (shell === 'bash')
    return `claude mcp add-json ${SERVER_NAME} '${json.replace(/'/g, `'\\''`)}'`;
  const cmd = `claude mcp add-json ${SERVER_NAME} ${windowsArg(json)}`;
  return shell === 'cmd' ? cmd : `cmd /c '${cmd.replace(/'/g, "''")}'`;
}

/** Characters cmd acts on between the quote marks the inner \" escapes toggle. */
export function cmdUnsafe(entry: ServerEntry): boolean {
  return /[&|<>^%!]/.test(JSON.stringify(entry));
}

/** MSVCRT quoting: backslashes before a quote (or the closing quote) double; quotes become \". */
function windowsArg(value: string): string {
  let out = '"';
  let slashes = 0;
  for (const ch of value) {
    if (ch === '\\') {
      slashes += 1;
      continue;
    }
    out += '\\'.repeat(ch === '"' ? slashes * 2 + 1 : slashes) + ch;
    slashes = 0;
  }
  return `${out}${'\\'.repeat(slashes * 2)}"`;
}

/** Where another client keeps its MCP config, and the snippet to add. Nothing is written. */
export function clientConfig(
  client: Exclude<Client, 'claude-code'>,
  entry: ServerEntry,
  ctx: { root: string; home: string; platform: NodeJS.Platform; appData: string | undefined },
): { path: string; snippet: string } {
  if (client === 'vscode') {
    return {
      path: join(ctx.root, '.vscode', 'mcp.json'),
      snippet: json({ servers: { [SERVER_NAME]: { type: 'stdio', ...entry } } }),
    };
  }
  const snippet = json({ mcpServers: { [SERVER_NAME]: entry } });
  if (client === 'cursor') return { path: join(ctx.root, '.cursor', 'mcp.json'), snippet };
  const dir =
    ctx.platform === 'win32'
      ? join(ctx.appData ?? join(ctx.home, 'AppData', 'Roaming'), 'Claude')
      : ctx.platform === 'darwin'
        ? join(ctx.home, 'Library', 'Application Support', 'Claude')
        : join(ctx.home, '.config', 'Claude');
  return { path: join(dir, 'claude_desktop_config.json'), snippet };
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2);
}
