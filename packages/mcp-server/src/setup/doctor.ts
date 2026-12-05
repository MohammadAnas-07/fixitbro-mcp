import { existsSync, statSync } from 'node:fs';
import { isLocalTargetUrl } from '@fixitbro/shared';
import { SERVER_NAME } from './clients.js';
import type { Runner } from './system.js';

export interface DoctorDeps {
  nodeVersion: string;
  projectRoot: string;
  /** Dev server URL from --target, TARGET_URL or detection; null if unknown. */
  target: string | null;
  claudePath: string | null;
  run: Runner;
  chromiumInstalled: () => boolean;
  /** Resolves true if anything answers HTTP at the URL. */
  reachable: (url: string) => Promise<boolean>;
  out: (line: string) => void;
}

interface Check {
  name: string;
  ok: boolean;
  hint: string;
}

const MIN_NODE = 22;

/** `fixitbro doctor`: one line per check, one fix hint per failure. Returns 1 if anything failed. */
export async function runDoctor(deps: DoctorDeps): Promise<number> {
  const checks = [
    nodeCheck(deps.nodeVersion),
    {
      name: 'Chromium installed',
      ok: deps.chromiumInstalled(),
      hint: 'npx playwright install chromium',
    },
    {
      name: `Project folder ${deps.projectRoot}`,
      ok: isDirectory(deps.projectRoot),
      hint: 'run `fixitbro doctor` from your project folder (or set PROJECT_ROOT)',
    },
    await targetCheck(deps),
    {
      name: 'Claude Code CLI found',
      ok: deps.claudePath !== null,
      hint: 'install Claude Code: npm install -g @anthropic-ai/claude-code',
    },
    ...(await registrationChecks(deps)),
  ];
  for (const check of checks) {
    deps.out(check.ok ? `[ok]   ${check.name}` : `[fail] ${check.name}\n       fix: ${check.hint}`);
  }
  return checks.every((c) => c.ok) ? 0 : 1;
}

function nodeCheck(version: string): Check {
  const major = Number(version.split('.')[0]);
  return {
    name: `Node ${version} (need ${String(MIN_NODE)}+)`,
    ok: major >= MIN_NODE,
    hint: `install Node ${String(MIN_NODE)} or newer from https://nodejs.org`,
  };
}

async function targetCheck(deps: DoctorDeps): Promise<Check> {
  const { target } = deps;
  if (target === null) {
    return {
      name: 'Dev server URL known',
      ok: false,
      hint: 'pass --target http://localhost:<port>',
    };
  }
  if (!isLocalTargetUrl(target)) {
    return {
      name: `Target ${target} is local`,
      ok: false,
      hint: 'use a localhost, 127.0.0.1 or [::1] URL',
    };
  }
  return {
    name: `Dev server reachable at ${target}`,
    ok: await deps.reachable(target),
    hint: 'start your dev server (e.g. npm run dev) or pass --target <url>',
  };
}

async function registrationChecks(deps: DoctorDeps): Promise<Check[]> {
  const registered = { name: 'fixitbro registered in Claude Code', hint: 'npx fixitbro init' };
  const connected = {
    name: 'fixitbro connected',
    hint: 'run `claude mcp get fixitbro` to see the error, then fix the items above',
  };
  if (deps.claudePath === null) {
    return [
      { ...registered, ok: false },
      { ...connected, ok: false },
    ];
  }
  // `claude mcp get` starts the server and reports whether it connected.
  const result = await deps.run(deps.claudePath, ['mcp', 'get', SERVER_NAME], {
    cwd: deps.projectRoot,
  });
  const ok = result.code === 0;
  return [
    { ...registered, ok },
    {
      ...connected,
      ok: ok && /\bconnected\b/i.test(result.stdout) && !/failed/i.test(result.stdout),
    },
  ];
}

function isDirectory(path: string): boolean {
  return existsSync(path) && statSync(path).isDirectory();
}

/** Any HTTP answer within 3 s counts; errors and timeouts do not. */
export async function httpReachable(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(3000), redirect: 'manual' });
    return true;
  } catch {
    return false; // Refused, timed out or not HTTP.
  }
}
