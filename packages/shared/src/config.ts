import { existsSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { z } from 'zod';
import { LocalTargetUrlSchema } from './schemas.js';
import { isLocalCdpUrl } from './target.js';

export const LogLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);
export type LogLevel = z.infer<typeof LogLevelSchema>;

export const BrowserModeSchema = z.enum(['launch', 'attach']);
export type BrowserMode = z.infer<typeof BrowserModeSchema>;

const PortSchema = z
  .string()
  .regex(/^\d+$/, 'must be a whole number')
  .transform(Number)
  .pipe(z.number().int().min(1, 'must be 1-65535').max(65535, 'must be 1-65535'));

/** Empty env values (e.g. `DEV_COMMAND=` in .env) count as unset. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

const EnvSchema = z
  .object({
    PORT: PortSchema.default(4310),
    DASHBOARD_PORT: PortSchema.default(4311),
    TARGET_URL: LocalTargetUrlSchema,
    PROJECT_ROOT: z
      .string()
      .min(1, 'is required')
      .transform((path, ctx) => {
        const real = resolveDirectory(path);
        if (real === null) {
          ctx.addIssue({ code: 'custom', message: `must be an existing directory: ${path}` });
          return z.NEVER;
        }
        return real;
      }),
    LOG_LEVEL: LogLevelSchema.default('info'),
    BROWSER_MODE: optional(BrowserModeSchema),
    CDP_URL: optional(
      z
        .string()
        .refine(isLocalCdpUrl, 'must be an http(s) or ws(s) URL on localhost, 127.0.0.1 or [::1]'),
    ),
    HEADLESS: optional(z.enum(['true', 'false'])),
    ALLOW_NETWORK_AUDIT: optional(z.enum(['true', 'false'])),
    BLOCK_EXTERNAL: optional(z.enum(['true', 'false'])),
    DASHBOARD_AUTOSTART: optional(z.enum(['true', 'false'])),
    DEV_COMMAND: optional(
      z
        .string()
        .refine(
          (line) => !hasShellMeta(line),
          'must be a plain command (no ; & | < > ` $ or unquoted parentheses); it runs without a shell',
        )
        .transform(splitCommand)
        .pipe(z.array(z.string()).min(1, 'must name a program')),
    ),
    LOG_FILE: optional(z.string()),
    VERIFY_COMMAND: optional(
      z
        .string()
        .refine(
          (line) => !hasShellMeta(line),
          'must be a plain command (no ; & | < > ` $ or unquoted parentheses); it runs without a shell',
        )
        .transform(splitCommand)
        .pipe(z.array(z.string()).min(1, 'must name a program'))
        .refine(
          (args) => !isWriteCommand(args),
          'must not run git or install/remove packages (it runs after every fix)',
        ),
    ),
    HMR_SETTLE_MS: optional(
      z
        .string()
        .regex(/^\d+$/, 'must be a whole number')
        .transform(Number)
        .pipe(z.number().max(30_000, 'must be at most 30000')),
    ),
  })
  .superRefine((env, ctx) => {
    if (env.BROWSER_MODE === 'attach' && env.CDP_URL === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['CDP_URL'],
        message: 'is required when BROWSER_MODE=attach',
      });
    }
    if (env.BLOCK_EXTERNAL === 'true' && env.BROWSER_MODE === 'attach') {
      ctx.addIssue({
        code: 'custom',
        path: ['BLOCK_EXTERNAL'],
        message: 'works only with BROWSER_MODE=launch (attach mode uses your own Chrome)',
      });
    }
    if (env.DEV_COMMAND !== undefined && env.LOG_FILE !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['LOG_FILE'],
        message: 'set DEV_COMMAND or LOG_FILE, not both',
      });
    }
    if (env.LOG_FILE !== undefined && resolveInside(env.PROJECT_ROOT, env.LOG_FILE) === null) {
      ctx.addIssue({ code: 'custom', path: ['LOG_FILE'], message: 'must be inside PROJECT_ROOT' });
    }
  });

export interface Config {
  port: number;
  dashboardPort: number;
  targetUrl: string;
  /** Real path (symlinks resolved) of an existing directory. */
  projectRoot: string;
  logLevel: LogLevel;
  browserMode: BrowserMode;
  /** Local DevTools endpoint; set when browserMode is 'attach'. */
  cdpUrl: string | null;
  headless: boolean;
  /** Program + args, spawned without a shell. Config only, never from tool input. */
  devCommand: string[] | null;
  /** Absolute path inside projectRoot. */
  logFile: string | null;
  /** Lets scan_dependencies run `npm audit` / `pnpm audit` (network) when the call also confirms. */
  allowNetworkAudit: boolean;
  /** Scan browser aborts every non-local request (launch mode only). Default false. */
  blockExternal: boolean;
  /** Start the dashboard with the MCP server instead of on first get_dashboard_url. */
  dashboardAutostart: boolean;
  /** Program + args run after each fix (no shell), e.g. ["pnpm", "typecheck"]. Never git or installs. */
  verifyCommand: string[] | null;
  /** Wait for the dev server's hot reload before re-checking. */
  hmrSettleMs: number;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Reads and validates config from env. Throws ConfigError listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw configError(parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`));
  }
  const data = parsed.data;
  return {
    port: data.PORT,
    dashboardPort: data.DASHBOARD_PORT,
    targetUrl: data.TARGET_URL,
    projectRoot: data.PROJECT_ROOT,
    logLevel: data.LOG_LEVEL,
    browserMode: data.BROWSER_MODE ?? 'launch',
    cdpUrl: data.CDP_URL ?? null,
    headless: data.HEADLESS !== 'false',
    devCommand: data.DEV_COMMAND ?? null,
    logFile: data.LOG_FILE === undefined ? null : resolveInside(data.PROJECT_ROOT, data.LOG_FILE),
    allowNetworkAudit: data.ALLOW_NETWORK_AUDIT === 'true',
    blockExternal: data.BLOCK_EXTERNAL === 'true',
    dashboardAutostart: data.DASHBOARD_AUTOSTART === 'true',
    verifyCommand: data.VERIFY_COMMAND ?? null,
    hmrSettleMs: data.HMR_SETTLE_MS ?? 1500,
  };
}

/** Splits a command line into args. Supports '...' and "..." quoting; no shell features. */
export function splitCommand(line: string): string[] {
  const args: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const m of line.matchAll(re)) {
    args.push(m[1] ?? m[2] ?? m[3] ?? '');
  }
  return args;
}

// Shell operators are never meaningful without a shell, so they signal a mistaken or hostile value.
const SHELL_META = /[;&|<>`$\r\n]/;

/** True if the line holds shell operators. Parentheses are allowed inside quotes (e.g. "Program Files (x86)"). */
export function hasShellMeta(line: string): boolean {
  if (SHELL_META.test(line)) return true;
  const unquoted = line.replace(/"[^"]*"|'[^']*'/g, '');
  return /[()]/.test(unquoted);
}

const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'pnpx', 'bunx']);
const INSTALL_VERBS = new Set([
  'install',
  'i',
  'add',
  'remove',
  'rm',
  'uninstall',
  'un',
  'update',
  'up',
  'upgrade',
  'ci',
  'link',
  'unlink',
  'dlx',
  'exec',
  'x',
  'publish',
]);

/** git anything, or a package manager verb that installs, removes, downloads or publishes. */
export function isWriteCommand(args: readonly string[]): boolean {
  const program = (args[0] ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.toLowerCase()
    .replace(/\.(?:cmd|exe|bat|ps1)$/, '');
  if (program === undefined || program === 'git') return true;
  if (!PACKAGE_MANAGERS.has(program)) return false;
  if (program === 'npx' || program === 'pnpx' || program === 'bunx') return true;
  const verb = args.slice(1).find((a) => !a.startsWith('-'));
  // Bare `pnpm` / `yarn` installs.
  return verb === undefined || INSTALL_VERBS.has(verb.toLowerCase());
}

/** Absolute path of `path` (relative to root) if it stays inside root, following symlinks when it exists. */
function resolveInside(root: string, path: string): string | null {
  const abs = resolve(root, path);
  const real = existsSync(abs) ? realpathSync.native(abs) : abs;
  const rel = relative(root, real);
  return rel.startsWith('..') || isAbsolute(rel) ? null : real;
}

function resolveDirectory(path: string): string | null {
  try {
    const real = realpathSync.native(path);
    return statSync(real).isDirectory() ? real : null;
  } catch {
    // Missing or unreadable path: reported by the caller as an invalid PROJECT_ROOT.
    return null;
  }
}

function configError(problems: string[]): ConfigError {
  return new ConfigError(
    `Invalid FixItBro config:\n${problems.map((p) => `  - ${p}`).join('\n')}\nSee .env.example.`,
  );
}
