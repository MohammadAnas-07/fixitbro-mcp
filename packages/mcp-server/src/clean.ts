import { lstat, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';

export interface CleanOptions {
  root: string;
  yes: boolean;
  /** Asks the question; null when there is no terminal to ask in. */
  ask: ((question: string) => Promise<string>) | null;
  out: (line: string) => void;
}

/**
 * `fixitbro-mcp clean`: deletes PROJECT_ROOT/.fixitbro (runs, issues, fixes, backups) after a
 * confirm. Never follows a symlinked `.fixitbro`. Returns the process exit code.
 */
export async function cleanStore({ root, yes, ask, out }: CleanOptions): Promise<number> {
  const dir = join(resolve(root), '.fixitbro');
  const info = await lstat(dir).catch(() => null);
  if (info === null) {
    out(`Nothing to clean: ${dir} does not exist.`);
    return 0;
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    out(`Refusing: ${dir} is not a plain folder.`);
    return 1;
  }
  if (!yes) {
    if (ask === null) {
      out('Refusing without a terminal to confirm. Run again with --yes.');
      return 1;
    }
    const answer = await ask(
      `Delete ${dir}? This removes all FixItBro runs, issues and fix backups (undo stops working). [y/N] `,
    );
    if (!/^y(es)?$/i.test(answer.trim())) {
      out('Cancelled.');
      return 0;
    }
  }
  await rm(dir, { recursive: true, force: true });
  out(`Deleted ${dir}.`);
  return 0;
}

/** Terminal prompt on stderr (stdout stays clean). */
export function terminalAsk(): ((question: string) => Promise<string>) | null {
  if (!process.stdin.isTTY) return null;
  return async (question) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      return await rl.question(question);
    } finally {
      rl.close();
    }
  };
}
