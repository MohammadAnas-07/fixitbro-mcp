import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { copyFixture, descendantPids } from './test-helpers.js';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as { port: number };
  await new Promise((r) => s.close(r));
  return port;
}

describe('shutdown', () => {
  it('leaves no orphan node or browser processes after the MCP client disconnects', async () => {
    const root = copyFixture('clean-app');
    const port = await freePort();
    // The dev command starts a grandchild (like `npm run dev` -> vite) and records both PIDs.
    writeFileSync(
      join(root, 'dev.mjs'),
      `import { spawn } from 'node:child_process';
import fs from 'node:fs';
const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
fs.writeFileSync('pids.json', JSON.stringify({ child: process.pid, grandchild: g.pid }));
await import('./server.js');
`,
    );
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [CLI],
      cwd: root,
      env: {
        ...process.env,
        TARGET_URL: `http://127.0.0.1:${String(port)}/`,
        PROJECT_ROOT: root,
        DEV_COMMAND: `node dev.mjs ${String(port)}`,
        LOG_LEVEL: 'error',
      },
      stderr: 'ignore',
    });
    const client = new Client({ name: 'shutdown-test', version: '0.0.0' });
    await client.connect(transport);
    const cli = transport.pid;
    expect(cli).not.toBeNull();

    await expect.poll(() => existsSync(join(root, 'pids.json')), { timeout: 15_000 }).toBe(true);
    const pids = JSON.parse(readFileSync(join(root, 'pids.json'), 'utf8')) as {
      child: number;
      grandchild: number;
    };
    // Launches the browser.
    const res = await client.callTool({ name: 'get_console_errors', arguments: { reload: true } });
    expect(res.isError).not.toBe(true);
    // The CLI's tree now holds the dev command and Chromium (several processes).
    const tree = descendantPids(cli ?? 0);
    expect(tree).toEqual(expect.arrayContaining([pids.child]));
    expect(tree.length).toBeGreaterThanOrEqual(4);

    await client.close(); // Closes the CLI's stdin.
    const all = [cli ?? 0, pids.child, pids.grandchild, ...tree];
    await expect.poll(() => all.filter(alive), { timeout: 20_000, interval: 250 }).toEqual([]);
  }, 90_000);
});
