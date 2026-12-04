import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { SessionOptions } from '@fixitbro/core';
import { createLogger, loadConfig } from '@fixitbro/shared';
import { createFixItBro, type FixItBro } from './server.js';

export type FixtureName = 'broken-app' | 'clean-app';

const fixtureUrl = (name: FixtureName) =>
  new URL(`../../../tests/fixtures/${name}/`, import.meta.url);

export interface Harness {
  client: Client;
  app: FixItBro;
  root: string;
  port: number;
  call: (name: string, args?: Record<string, unknown>) => Promise<ToolResult>;
  close: () => Promise<void>;
  /** Every line the FixItBro logger wrote (debug level). */
  logLines: string[];
}

export interface ToolResult {
  isError: boolean;
  text: string;
  /** Parsed JSON body, or null when the tool returned an error message. */
  json: unknown;
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      srv.close(() => {
        resolve(port);
      });
    });
  });
}

/** Copies a fixture app to a temp dir and returns its real path. */
export function copyFixture(name: FixtureName = 'broken-app'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-fixture-')));
  cpSync(fixtureUrl(name), dir, { recursive: true });
  return dir;
}

/** Starts FixItBro (which spawns the fixture via DEV_COMMAND) and connects an MCP client in memory. */
export async function startHarness(
  fixture: FixtureName = 'broken-app',
  env: Record<string, string> = {},
  opts: SessionOptions = {},
): Promise<Harness> {
  const root = copyFixture(fixture);
  const port = await freePort();
  const corsPort = await freePort();
  const config = loadConfig({
    TARGET_URL: `http://127.0.0.1:${String(port)}/`,
    PROJECT_ROOT: root,
    DEV_COMMAND: `node server.js ${String(port)} ${String(corsPort)}`,
    LOG_LEVEL: 'error',
    HMR_SETTLE_MS: '0',
    ...env,
  });
  const logLines: string[] = [];
  const app = createFixItBro(
    config,
    createLogger({ level: 'debug', write: (line) => logLines.push(line) }),
    opts,
  );
  await app.start();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'fixitbro-test', version: '0.0.0' });
  await Promise.all([app.server.connect(serverTransport), client.connect(clientTransport)]);

  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolResult> => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { type: string; text?: string }[];
    const text = content.map((c) => c.text ?? '').join('');
    const isError = result.isError === true;
    return { isError, text, json: isError ? null : (JSON.parse(text) as unknown) };
  };

  const close = async (): Promise<void> => {
    await client.close();
    await app.close();
    rmSync(root, { recursive: true, force: true });
  };
  return { client, app, root, port, call, close, logLines };
}
