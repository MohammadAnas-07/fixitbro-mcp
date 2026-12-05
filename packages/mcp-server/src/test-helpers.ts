import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { SessionOptions } from '@fixitbro/core';
import { createLogger, loadConfig } from '@fixitbro/shared';
import { createFixItBro, type FixItBro } from './server.js';

export type FixtureName = 'broken-app' | 'clean-app' | 'vite-app';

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

interface ToolResult {
  isError: boolean;
  text: string;
  /** Parsed result (null for errors) with `{ untrusted, text }` wrappers replaced by their text. */
  json: unknown;
  /** Parsed result as sent (untrusted fields still wrapped). */
  wire: unknown;
}

async function freePort(): Promise<number> {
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

/**
 * Copies a fixture app to a temp dir and returns its real path. vite-app goes to the repo's
 * gitignored `.tmp/` (so Vite finds the workspace) and links the fixture's installed node_modules.
 */
export function copyFixture(name: FixtureName = 'broken-app'): string {
  const src = fileURLToPath(fixtureUrl(name));
  if (name !== 'vite-app') {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'fixitbro-fixture-')));
    cpSync(src, dir, { recursive: true });
    return dir;
  }
  const tmp = fileURLToPath(new URL('../../../.tmp/', import.meta.url));
  mkdirSync(tmp, { recursive: true });
  const dir = realpathSync.native(mkdtempSync(join(tmp, 'vite-app-')));
  const skip = new Set(['node_modules', '.vite-cache']);
  cpSync(src, dir, { recursive: true, filter: (from) => !skip.has(basename(from)) });
  symlinkSync(join(src, 'node_modules'), join(dir, 'node_modules'), 'junction');
  return dir;
}

function devCommand(name: FixtureName, port: number, corsPort: number): string {
  return name === 'vite-app'
    ? `node node_modules/vite/bin/vite.js --port ${String(port)}`
    : `node server.js ${String(port)} ${String(corsPort)}`;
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
    DEV_COMMAND: devCommand(fixture, port, corsPort),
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
    const raw = content.map((c) => c.text ?? '').join('');
    const isError = result.isError === true;
    // Every result, errors included, is JSON; `text` is the error message for errors.
    const wire = JSON.parse(raw) as unknown;
    const text = isError ? (wire as { error: string }).error : raw;
    return { isError, text, wire, json: isError ? null : unwrap(wire) };
  };

  const close = async (): Promise<void> => {
    await client.close();
    await app.close();
    rmSync(root, { recursive: true, force: true });
  };
  return { client, app, root, port, call, close, logLines };
}

/** Replaces every `{ untrusted: true, text }` wrapper by its text, so tests read plain values. */
export function unwrap(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unwrap);
  if (value === null || typeof value !== 'object') return value;
  const obj = value as Record<string, unknown>;
  if (obj.untrusted === true && typeof obj.text === 'string') return obj.text;
  return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, unwrap(v)]));
}

interface ProcRow {
  pid: number;
  ppid: number;
  /** Resident memory (working set on Windows). */
  bytes: number;
}

function processTable(): ProcRow[] {
  if (process.platform === 'win32') {
    const out = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize | ConvertTo-Json -Compress',
      ],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    );
    const rows = JSON.parse(out) as {
      ProcessId: number;
      ParentProcessId: number;
      WorkingSetSize: number;
    }[];
    return rows.map((r) => ({
      pid: r.ProcessId,
      ppid: r.ParentProcessId,
      bytes: r.WorkingSetSize,
    }));
  }
  const out = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8' });
  return out
    .trim()
    .split('\n')
    .map((l) => l.trim().split(/\s+/).map(Number))
    .map(([pid = 0, ppid = 0, kb = 0]) => ({ pid, ppid, bytes: kb * 1024 }));
}

function descendants(root: number, rows: ProcRow[]): ProcRow[] {
  const out: ProcRow[] = [];
  const queue = [root];
  while (queue.length > 0) {
    const p = queue.shift() ?? 0;
    for (const row of rows)
      if (row.ppid === p && row.pid !== p) {
        out.push(row);
        queue.push(row.pid);
      }
  }
  return out;
}

/** All descendant PIDs of `pid` (dev command, its children, Chromium). */
export function descendantPids(pid: number): number[] {
  return descendants(pid, processTable()).map((r) => r.pid);
}

/** Resident memory of the descendants of `pid` (plus `pid` itself when asked), in bytes. */
export function descendantMemoryBytes(pid: number, includeSelf = false): number {
  const rows = processTable();
  const tree = descendants(pid, rows);
  if (includeSelf) tree.push(...rows.filter((r) => r.pid === pid));
  return tree.reduce((sum, r) => sum + r.bytes, 0);
}
