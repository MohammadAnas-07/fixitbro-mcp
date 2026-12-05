import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, join } from 'node:path';
import spawn from 'cross-spawn';
import { chromium } from 'playwright';

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export type Runner = (
  program: string,
  args: string[],
  opts: { cwd: string; inherit?: boolean },
) => Promise<RunResult>;

const RUN_TIMEOUT_MS = 60_000;

/** First match for `name` on PATH (PATHEXT on Windows), or null. */
export function findOnPath(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const exts =
    process.platform === 'win32' ? (env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';') : [''];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (dir === '') continue;
    for (const ext of exts) {
      const file = join(dir, name + ext.toLowerCase());
      if (existsSync(file)) return file;
    }
  }
  return null;
}

/**
 * Runs a program with an args array and no shell. cross-spawn handles Windows .cmd shims
 * (npm-installed `claude`, `npx`) and escapes each argument for cmd.exe.
 */
export const runCommand: Runner = (program, args, opts) =>
  new Promise((resolve) => {
    const child = spawn(program, args, {
      cwd: opts.cwd,
      stdio: opts.inherit === true ? 'inherit' : ['ignore', 'pipe', 'pipe'],
      timeout: RUN_TIMEOUT_MS,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', (error) => {
      resolve({ code: -1, stdout, stderr: stderr + error.message });
    });
    child.on('close', (code) => {
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });

/** True when Playwright's Chromium is downloaded. */
export function chromiumInstalled(): boolean {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false; // Unknown platform or broken install: report it as missing.
  }
}

/** `playwright install chromium` via Node, so no shell or npx is needed. */
export async function installChromium(cwd: string): Promise<boolean> {
  const cli = createRequire(import.meta.url).resolve('playwright/cli');
  const result = await runCommand(process.execPath, [cli, 'install', 'chromium'], {
    cwd,
    inherit: true,
  });
  return result.code === 0;
}
