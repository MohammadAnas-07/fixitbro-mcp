import { join, sep } from 'node:path';
import { z } from 'zod';

export const ClientSchema = z.enum(['claude-code', 'claude-desktop', 'cursor', 'vscode']);
export type Client = z.infer<typeof ClientSchema>;

export const SERVER_NAME = 'fixitbro';

export interface ServerEntry {
  command: string;
  args: string[];
  env: Record<string, string>;
}

/**
 * How an MCP client starts this server. From an npx cache the path is temporary, so use npx with
 * the pinned version; otherwise (global, local or tarball install) run this script with this Node.
 */
export function launchCommand(
  scriptPath: string,
  version: string,
  platform: NodeJS.Platform,
  nodePath: string,
): { command: string; args: string[] } {
  if (scriptPath.includes(`${sep}_npx${sep}`) || scriptPath.includes('/_npx/')) {
    const npx = ['npx', '-y', `fixitbro@${version}`];
    // MCP clients spawn without a shell; on Windows npx is a .cmd shim that needs cmd.
    return platform === 'win32'
      ? { command: 'cmd', args: ['/c', ...npx] }
      : { command: 'npx', args: npx.slice(1) };
  }
  return { command: nodePath, args: [scriptPath] };
}

/** `claude mcp add-json` arguments. Passed as an array, never through a shell. */
export function claudeAddArgs(entry: ServerEntry): string[] {
  return ['mcp', 'add-json', SERVER_NAME, JSON.stringify({ type: 'stdio', ...entry })];
}

/** Copy-paste form of claudeAddArgs for --print (POSIX shell quoting). */
export function claudeAddCommandLine(entry: ServerEntry): string {
  const json = JSON.stringify({ type: 'stdio', ...entry }).replace(/'/g, `'\\''`);
  return `claude mcp add-json ${SERVER_NAME} '${json}'`;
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
