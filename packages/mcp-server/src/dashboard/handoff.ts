import { readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureIgnored } from '@fixitbro/core';
import { z } from 'zod';
import { HOST } from './server.js';

/**
 * `.fixitbro/dashboard.json`: the running dashboard's URL (with its session token), so
 * `pnpm dashboard` can reuse it. Mode 0600, inside the gitignored `.fixitbro/` folder, removed on close.
 */
const FILE = 'dashboard.json';
const PROBE_TIMEOUT_MS = 1500;

const InfoSchema = z.object({
  url: z.url().refine((u) => new URL(u).hostname === HOST, 'dashboard must be on 127.0.0.1'),
  pid: z.number().int(),
});

export async function writeDashboardInfo(projectRoot: string, url: string): Promise<void> {
  const dir = join(projectRoot, '.fixitbro');
  await mkdir(dir, { recursive: true });
  ensureIgnored(dir);
  await writeFile(join(dir, FILE), JSON.stringify({ url, pid: process.pid }), { mode: 0o600 });
}

export async function removeDashboardInfo(projectRoot: string, url: string): Promise<void> {
  // Only remove our own entry: another process may have started a newer dashboard.
  if ((await readInfo(projectRoot))?.url === url) await rm(join(projectRoot, '.fixitbro', FILE));
}

/** The URL of a dashboard that is up and accepts its token, or null. */
export async function findLiveDashboard(
  projectRoot: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const info = await readInfo(projectRoot);
  if (info === null) return null;
  const url = new URL(info.url);
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  if (token === null) return null;
  try {
    const res = await fetchFn(new URL('/api/state', url.origin), {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return res.ok ? info.url : null;
  } catch {
    // Not running any more (stale file): start a new one.
    return null;
  }
}

async function readInfo(projectRoot: string): Promise<z.infer<typeof InfoSchema> | null> {
  const text = await readFile(join(projectRoot, '.fixitbro', FILE), 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    const parsed = InfoSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    // Corrupt file: treat as absent.
    return null;
  }
}
