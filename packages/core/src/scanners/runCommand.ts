import spawn from 'cross-spawn';
import type { CommandResult } from './context.js';

const TIMEOUT_MS = 60_000;
const MAX_STDOUT = 8 * 1024 * 1024;

/**
 * Runs a fixed program with an args array: no shell, cross-spawn resolves `.cmd` shims on Windows.
 * Callers pass constant programs (git, npm, pnpm), never tool input.
 */
export function runCommand(program: string, args: string[], cwd: string): Promise<CommandResult> {
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: TIMEOUT_MS,
    });
    let stdout = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
      if (stdout.length < MAX_STDOUT) stdout += chunk;
    });
    child.on('error', () => {
      resolve({ code: null, stdout });
    });
    child.on('close', (code) => {
      resolve({ code, stdout });
    });
  });
}
