import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigError, isLocalTargetUrl, loadConfig } from '@fixitbro/shared';
import {
  claudeAddArgs,
  claudeAddCommandLine,
  clientConfig,
  cmdUnsafe,
  SERVER_NAME,
  type Client,
  type Launch,
  type ServerEntry,
  type Shell,
} from './clients.js';
import { detectProject, readProject, type Detected } from './detect.js';
import type { Runner } from './system.js';

type Ask = (question: string) => Promise<string>;

export interface InitOptions {
  yes: boolean;
  print: boolean;
  target: string | undefined;
  client: Client;
  /** Shell the printed command is quoted for. */
  shell: Shell;
}

export interface InitDeps {
  cwd: string;
  /** null when stdin is not a terminal: opt-ins are declined. */
  ask: Ask | null;
  out: (line: string) => void;
  /** Path of the `claude` CLI, or null. */
  claudePath: string | null;
  run: Runner;
  launch: Launch;
  chromiumInstalled: () => boolean;
  installChromium: (cwd: string) => Promise<boolean>;
  home: string;
  platform: NodeJS.Platform;
  appData: string | undefined;
}

/** `fixitbro init`: detect, confirm, register. Never edits project files or starts the dev server. Returns the exit code. */
export async function runInit(opts: InitOptions, deps: InitDeps): Promise<number> {
  const { out } = deps;
  const root = await findRoot(deps);
  if (root === null) {
    out('No package.json here. Run `npx fixitbro init` from your project folder.');
    return 1;
  }
  const project = readProject(root);
  const detected = detectProject(project?.packageJson, project?.files ?? emptyFiles());
  const target = await chooseTarget(opts, detected, deps);
  if (target === null) {
    out('Could not detect the dev server port. Re-run with --target http://localhost:<port>.');
    return 1;
  }
  if (!isLocalTargetUrl(target)) {
    out(`Refusing ${target}: FixItBro only checks localhost, 127.0.0.1 or [::1].`);
    return 1;
  }
  out(`Project:     ${root}`);
  out(`Dev command: ${detected.devCommand ?? 'not found'}${frameworkNote(detected)}`);
  out(`Target:      ${target}`);
  // --print changes nothing, so it needs no terminal to confirm in.
  const accepted =
    (opts.print && deps.ask === null) ||
    (await confirm(deps, opts, 'Use these settings? [Y/n] ', true));
  if (!accepted) {
    out(
      deps.ask === null
        ? 'No terminal to confirm in: re-run with --yes to accept these settings.'
        : 'Nothing changed. Re-run with --target <url> to use another address.',
    );
    return 1;
  }
  const env: Record<string, string> = { PROJECT_ROOT: root, TARGET_URL: target };
  if (
    detected.devCommand !== null &&
    (await confirm(
      deps,
      opts,
      `Let FixItBro start \`${detected.devCommand}\` itself to read its logs? Say no if you run it yourself. [y/N] `,
      false,
    ))
  ) {
    env.DEV_COMMAND = detected.devCommand;
  }
  try {
    loadConfig(env); // Same rules the server applies at start.
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    out(error.message);
    return 1;
  }
  const { cached, ...command } = deps.launch;
  const entry: ServerEntry = { ...command, env };
  out(
    cached
      ? 'Mode:        npx (running from the npx cache, which can be pruned, so it registers `npx -y fixitbro@<version> serve`)'
      : 'Mode:        node (stable install, registers this node and script path)',
  );
  if (opts.client !== 'claude-code') return printOtherClient(opts.client, entry, root, deps);
  const registered = await registerClaudeCode(entry, root, opts, deps);
  if (registered === 'failed') return 1;
  await offerChromium(root, opts, deps);
  out(
    registered === 'printed'
      ? `Set up: run the command above to register fixitbro for ${root}.`
      : `Set up: fixitbro is registered in Claude Code for ${root} (target ${target}).`,
  );
  out(
    'Open: restart Claude Code, then say "open the fixitbro dashboard" (or run `npx fixitbro dashboard`).',
  );
  out(`Remove: claude mcp remove ${SERVER_NAME}`);
  return 0;
}

async function findRoot(deps: InitDeps): Promise<string | null> {
  if (existsSync(join(deps.cwd, 'package.json'))) return realpathSync.native(deps.cwd);
  if (deps.ask === null) return null;
  const answer = (await deps.ask('No package.json here. Path to your project folder: ')).trim();
  if (answer === '' || !existsSync(join(answer, 'package.json'))) return null;
  return realpathSync.native(answer);
}

async function chooseTarget(
  opts: InitOptions,
  detected: Detected,
  deps: InitDeps,
): Promise<string | null> {
  if (opts.target !== undefined) return opts.target;
  if (detected.port !== null) return `http://localhost:${String(detected.port)}`;
  if (opts.yes || deps.ask === null) return null;
  const answer = (await deps.ask('Dev server URL (e.g. http://localhost:3000): ')).trim();
  return answer === '' ? null : answer;
}

/** --yes takes the default; without a terminal every question is declined. */
async function confirm(
  deps: InitDeps,
  opts: InitOptions,
  question: string,
  defaultYes: boolean,
): Promise<boolean> {
  if (opts.yes) return defaultYes;
  if (deps.ask === null) return false;
  const answer = (await deps.ask(question)).trim().toLowerCase();
  if (answer === '') return defaultYes;
  return answer === 'y' || answer === 'yes';
}

async function registerClaudeCode(
  entry: ServerEntry,
  root: string,
  opts: InitOptions,
  deps: InitDeps,
): Promise<'registered' | 'printed' | 'failed'> {
  const { out, claudePath } = deps;
  if (opts.print || claudePath === null) {
    if (claudePath === null && !opts.print) out('Claude Code CLI (`claude`) not found.');
    out(`Run this in ${opts.shell}, in your project folder:`);
    out(claudeAddCommandLine(entry, opts.shell));
    if (opts.shell !== 'bash' && cmdUnsafe(entry)) {
      out(
        'Warning: the path has & | < > ^ % or !, which cmd may misread. Prefer `npx fixitbro init`.',
      );
    }
    out(`JSON: ${JSON.stringify({ type: 'stdio', ...entry })}`);
    return 'printed';
  }
  const existing = await deps.run(claudePath, ['mcp', 'get', SERVER_NAME], { cwd: root });
  if (existing.code === 0) {
    if (
      !(await confirm(deps, opts, 'fixitbro is already registered here. Replace it? [Y/n] ', true))
    ) {
      out('Kept the existing registration.');
      return 'failed';
    }
    await deps.run(claudePath, ['mcp', 'remove', SERVER_NAME, '-s', 'local'], { cwd: root });
  }
  // Local scope: stored in the user's Claude config for this folder, not in the project.
  const added = await deps.run(claudePath, claudeAddArgs(entry), { cwd: root });
  if (added.code !== 0) {
    out(`claude mcp add-json failed: ${(added.stderr || added.stdout).trim()}`);
    out(`Run it yourself (${opts.shell}):`);
    out(claudeAddCommandLine(entry, opts.shell));
    return 'failed';
  }
  return 'registered';
}

async function offerChromium(root: string, opts: InitOptions, deps: InitDeps): Promise<void> {
  if (deps.chromiumInstalled()) return;
  const question =
    'Chromium for Playwright is missing (FixItBro needs it). Download it now? [y/N] ';
  if ((await confirm(deps, opts, question, false)) && (await deps.installChromium(root))) return;
  deps.out('Chromium not installed. Later: npx playwright install chromium');
}

function printOtherClient(
  client: Exclude<Client, 'claude-code'>,
  entry: ServerEntry,
  root: string,
  deps: InitDeps,
): number {
  const { path, snippet } = clientConfig(client, entry, { root, ...deps });
  deps.out(`Add this to ${path} (merge with any servers already there):`);
  deps.out(snippet);
  deps.out(`Then restart ${client} and ask it to "open the fixitbro dashboard".`);
  return 0;
}

function frameworkNote(detected: Detected): string {
  return detected.framework === null ? '' : ` (${detected.framework})`;
}

function emptyFiles(): { lockfiles: string[]; viteConfig: null } {
  return { lockfiles: [], viteConfig: null };
}
