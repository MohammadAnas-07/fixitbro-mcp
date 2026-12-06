import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `.fixitbro/` ignores itself in git (its backups are unredacted originals), so the user's own
 * .gitignore is never touched. An existing file is kept; the folder must already exist.
 */
export function ensureIgnored(dir: string): void {
  try {
    writeFileSync(join(dir, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}
