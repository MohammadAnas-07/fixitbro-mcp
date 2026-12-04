import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { renameWithRetry } from '../files/rename.js';

/**
 * Writes via a temp file in the same folder + rename, so a crash never leaves a half-written file.
 * Keeps the existing file's mode.
 */
export async function atomicWriteFile(abs: string, data: Buffer | string): Promise<void> {
  const mode = await stat(abs).then(
    (s) => s.mode & 0o777,
    () => undefined,
  );
  const tmp = join(
    dirname(abs),
    `.${basename(abs)}.fixitbro-${randomBytes(6).toString('hex')}.tmp`,
  );
  try {
    await writeFile(tmp, data, mode === undefined ? {} : { mode });
    await renameWithRetry(tmp, abs);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/** Copies the original bytes to `<dir>/<path>` with mode 0600 (owner only; a no-op on Windows). */
export async function backupFile(dir: string, path: string, bytes: Buffer): Promise<void> {
  const dest = join(dir, ...path.split('/'));
  await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
  await writeFile(dest, bytes, { mode: 0o600 });
  await chmod(dest, 0o600);
}

export function readBackup(dir: string, path: string): Promise<Buffer> {
  return readFile(join(dir, ...path.split('/')));
}
