import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Logger } from '@fixitbro/shared';

/** Backups and fix records younger than this are never removed by the age rule. */
export const BACKUP_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** `.fixitbro/` size cap, checked at startup. */
export const MAX_STORE_BYTES = 50 * 1024 * 1024;

export interface BackupPolicy {
  /** Fix ids whose record still exists: their backups are only removed by the size cap. */
  known: ReadonlySet<string>;
  /** Fix ids that can still be undone (or are mid-fix): never removed. */
  protected: ReadonlySet<string>;
  now: number;
  maxBytes: number;
}

interface Entry {
  path: string;
  name: string;
  bytes: number;
  mtimeMs: number;
}

/**
 * Removes backups of fixes whose record is gone and that are older than BACKUP_MIN_AGE_MS. Then,
 * while `.fixitbro/` is over maxBytes: `.invalid` store files, then the oldest unprotected
 * backups. `.bak` files and backups of undoable fixes are kept even over the cap.
 */
export async function enforceRetention(
  dir: string,
  policy: BackupPolicy,
  logger: Logger,
): Promise<{ removed: string[]; bytes: number }> {
  const removed: string[] = [];
  const drop = async (e: Entry): Promise<void> => {
    await rm(e.path, { recursive: true, force: true });
    removed.push(e.name);
  };
  const backups = await entries(join(dir, 'backups'));
  const kept: Entry[] = [];
  for (const b of backups) {
    const orphanAndOld = !policy.known.has(b.name) && policy.now - b.mtimeMs > BACKUP_MIN_AGE_MS;
    if (orphanAndOld && !policy.protected.has(b.name)) await drop(b);
    else kept.push(b);
  }
  let bytes = (await sizeOf(dir)) - sum(backups) + sum(kept);
  if (bytes > policy.maxBytes) {
    const invalid = (await entries(dir)).filter((e) => e.name.endsWith('.invalid'));
    const candidates = [
      ...invalid,
      ...kept.filter((b) => !policy.protected.has(b.name)).sort((a, b) => a.mtimeMs - b.mtimeMs),
    ];
    for (const e of candidates) {
      if (bytes <= policy.maxBytes) break;
      await drop(e);
      bytes -= e.bytes;
    }
  }
  if (bytes > policy.maxBytes)
    logger.warn(
      '.fixitbro is over its size cap; the rest are backups of fixes you can still undo',
      {
        bytes,
        maxBytes: policy.maxBytes,
      },
    );
  if (removed.length > 0) logger.info('retention removed old FixItBro data', { removed });
  return { removed, bytes };
}

async function entries(dir: string): Promise<Entry[]> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
  const out: Entry[] = [];
  for (const name of names) {
    const path = join(dir, name);
    const info = await lstat(path);
    out.push({ path, name, bytes: await sizeOf(path), mtimeMs: info.mtimeMs });
  }
  return out;
}

/** Bytes under path; symlinks are not followed. */
async function sizeOf(path: string): Promise<number> {
  const info = await lstat(path);
  if (!info.isDirectory()) return info.size;
  let total = 0;
  for (const name of await readdir(path)) total += await sizeOf(join(path, name));
  return total;
}

function sum(list: readonly Entry[]): number {
  return list.reduce((n, e) => n + e.bytes, 0);
}
