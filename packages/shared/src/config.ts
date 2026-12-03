import { realpathSync, statSync } from 'node:fs';
import { z } from 'zod';
import { LocalTargetUrlSchema } from './schemas.js';

export const LogLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);
export type LogLevel = z.infer<typeof LogLevelSchema>;

const PortSchema = z
  .string()
  .regex(/^\d+$/, 'must be a whole number')
  .transform(Number)
  .pipe(z.number().int().min(1, 'must be 1-65535').max(65535, 'must be 1-65535'));

const EnvSchema = z.object({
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
});

export interface Config {
  port: number;
  dashboardPort: number;
  targetUrl: string;
  /** Real path (symlinks resolved) of an existing directory. */
  projectRoot: string;
  logLevel: LogLevel;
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
  };
}

function resolveDirectory(path: string): string | null {
  try {
    const real = realpathSync(path);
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
