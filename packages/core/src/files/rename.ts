import { rename } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

/** Windows answers these while another process (a dev server's file watcher, antivirus, an
 * indexer) briefly holds the file or its folder. */
const TRANSIENT = new Set(['EPERM', 'EACCES', 'EBUSY']);
const DELAYS_MS = [10, 20, 40, 80, 160, 320, 640, 1000];

/** rename() that retries transient Windows lock errors for up to ~2.3 s, like graceful-fs. */
export async function renameWithRetry(
  from: string,
  to: string,
  doRename: (from: string, to: string) => Promise<void> = rename,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await doRename(from, to);
      return;
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : '';
      const delay = DELAYS_MS[attempt];
      if (!TRANSIENT.has(code) || delay === undefined) throw error;
      await sleep(delay);
    }
  }
}
