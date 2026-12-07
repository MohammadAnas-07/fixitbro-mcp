import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

type Framework = 'vite' | 'next' | 'cra' | 'node';

export interface ProjectFiles {
  /** Lockfile names present in the project folder. */
  lockfiles: string[];
  /** Text of vite.config.*, if there is one. */
  viteConfig: string | null;
}

export interface Detected {
  /** package.json script used to run the dev server (dev, start or serve). */
  script: string | null;
  /** e.g. "pnpm run dev". */
  devCommand: string | null;
  framework: Framework | null;
  port: number | null;
}

const PackageJsonSchema = z.object({
  scripts: z.record(z.string(), z.string()).optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

const DEV_SCRIPTS = ['dev', 'start', 'serve'] as const;
const LOCKFILES: [string, string][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
];
const VITE_CONFIGS = ['ts', 'mts', 'js', 'mjs', 'cjs'].map((ext) => `vite.config.${ext}`);
const DEFAULT_PORTS: Record<Framework, number | null> = {
  vite: 5173,
  next: 3000,
  cra: 3000,
  node: null,
};

/** Finds the dev script, framework and port from package.json and config files. Pure. */
export function detectProject(packageJson: unknown, files: ProjectFiles): Detected {
  const pkg = PackageJsonSchema.safeParse(packageJson);
  const scripts = pkg.success ? (pkg.data.scripts ?? {}) : {};
  const deps = pkg.success ? { ...pkg.data.devDependencies, ...pkg.data.dependencies } : {};
  const script = DEV_SCRIPTS.find((name) => scripts[name] !== undefined) ?? null;
  const line = script === null ? '' : (scripts[script] ?? '');
  const framework = detectFramework(line, deps);
  const port =
    portFromScript(line) ??
    (framework === 'vite' ? portFromViteConfig(files.viteConfig) : null) ??
    (framework === null ? null : DEFAULT_PORTS[framework]);
  const pm = LOCKFILES.find(([file]) => files.lockfiles.includes(file))?.[1] ?? 'npm';
  return { script, devCommand: script === null ? null : `${pm} run ${script}`, framework, port };
}

/** Reads package.json and the files detection needs. Returns null when there is no package.json. */
export function readProject(root: string): { packageJson: unknown; files: ProjectFiles } | null {
  const pkgPath = join(root, 'package.json');
  if (!existsSync(pkgPath)) return null;
  const packageJson = parseJson(readFileSync(pkgPath, 'utf8'));
  const lockfiles = LOCKFILES.map(([file]) => file).filter((file) => existsSync(join(root, file)));
  const vite = VITE_CONFIGS.find((file) => existsSync(join(root, file)));
  const viteConfig = vite === undefined ? null : readFileSync(join(root, vite), 'utf8');
  return { packageJson, files: { lockfiles, viteConfig } };
}

/** PROJECT_ROOT: --root, env, then cwd. TARGET_URL: --target, env, then the detected port. */
export function projectEnv(
  env: NodeJS.ProcessEnv,
  cwd: string,
  flags: { target?: string | undefined; root?: string | undefined },
): NodeJS.ProcessEnv {
  const root = flags.root === undefined ? (env.PROJECT_ROOT ?? cwd) : resolve(cwd, flags.root);
  const project = readProject(root);
  const port = project === null ? null : detectProject(project.packageJson, project.files).port;
  const detected = port === null ? undefined : `http://localhost:${String(port)}`;
  return { ...env, PROJECT_ROOT: root, TARGET_URL: flags.target ?? env.TARGET_URL ?? detected };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null; // Broken package.json: detection finds nothing and init asks.
  }
}

function detectFramework(line: string, deps: Record<string, string>): Framework | null {
  if (/\bvite\b/.test(line)) return 'vite';
  if (/\bnext\b/.test(line)) return 'next';
  if (/\breact-scripts\b/.test(line)) return 'cra';
  if (/\b(node|nodemon|tsx|ts-node)\b/.test(line)) return 'node';
  if (deps.vite !== undefined) return 'vite';
  if (deps.next !== undefined) return 'next';
  if (deps['react-scripts'] !== undefined) return 'cra';
  return null;
}

function portFromScript(line: string): number | null {
  const match = /(?:--port[= ]|\s-p[= ]?)(\d+)|\bPORT=(\d+)/.exec(line);
  return toPort(match?.[1] ?? match?.[2]);
}

function portFromViteConfig(text: string | null): number | null {
  if (text === null) return null;
  return toPort(/\bport\s*:\s*(\d+)/.exec(text)?.[1]);
}

function toPort(value: string | undefined): number | null {
  if (value === undefined) return null;
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}
