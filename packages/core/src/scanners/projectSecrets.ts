import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, extname, join, relative, sep } from 'node:path';
import type { IssueDraft } from '../issues/build.js';
import { MAX_FILE_BYTES } from '../files/fileReader.js';
import { finding, type ScanContext, type Scanner } from './context.js';
import {
  findGenericSecrets,
  findKeys,
  isPlaceholder,
  lineAt,
  looksRandom,
  looksSecretName,
  maskedSnippet,
} from './secretPatterns.js';

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  '.git',
  '.fixitbro',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.cache',
  '.vercel',
  '.output',
  'vendor',
]);
const TEXT_EXT = new Set([
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.vue',
  '.svelte',
  '.astro',
  '.json',
  '.yml',
  '.yaml',
  '.toml',
  '.ini',
  '.html',
  '.py',
  '.rb',
  '.go',
  '.java',
  '.php',
  '.sh',
]);
const SKIP_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'composer.lock']);
const MAX_FILES = 3000;
const MAX_DEPTH = 12;
const ENV_FILE = /^\.env(?:\..+)?$/;
const ENV_TEMPLATE = /^\.env\.(?:example|sample|template|dist|defaults)$/;
const ROTATE_HINT =
  'Rotate this key first, then load it from an untracked .env file or a secret manager.';

/** Read-only checks on PROJECT_ROOT: tracked .env, .gitignore coverage, hardcoded keys, real-looking .env.example values. */
export const projectSecretsScanner: Scanner = {
  name: 'project_secrets',
  usesTarget: false,
  async scan(ctx: ScanContext): Promise<IssueDraft[]> {
    const files = walk(ctx.projectRoot);
    const envFiles = files.filter((f) => ENV_FILE.test(basename(f)));
    return [
      ...(await trackedEnv(ctx)),
      ...gitignoreCoverage(ctx.projectRoot, envFiles),
      ...envFiles
        .filter((f) => ENV_TEMPLATE.test(basename(f)))
        .flatMap((f) => templateValues(ctx.projectRoot, f)),
      ...files
        .filter(
          (f) =>
            !ENV_FILE.test(basename(f)) && TEXT_EXT.has(extname(f)) && !SKIP_FILES.has(basename(f)),
        )
        .flatMap((f) => sourceSecrets(ctx.projectRoot, f)),
    ];
  },
};

/** Root-relative forward-slash paths of regular files (symlinks are skipped, so nothing leaves the root). */
function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string, depth: number): void => {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (out.length >= MAX_FILES) return;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(abs, depth + 1);
      } else if (entry.isFile()) {
        out.push(relative(root, abs).split(sep).join('/'));
      }
    }
  };
  visit(root, 0);
  return out;
}

function readText(root: string, file: string): string | null {
  const abs = join(root, file);
  const stat = lstatSync(abs);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
  return readFileSync(abs, 'utf8');
}

async function trackedEnv(ctx: ScanContext): Promise<IssueDraft[]> {
  const res = await ctx.run('git', ['ls-files', '-z'], ctx.projectRoot);
  if (res.code !== 0) {
    ctx.notes.push('Not a git repository (or git missing): the committed .env check was skipped.');
    return [];
  }
  return res.stdout
    .split('\0')
    .filter((f) => ENV_FILE.test(basename(f)) && !ENV_TEMPLATE.test(basename(f)))
    .map((file) =>
      finding('project_secrets', {
        type: 'secret',
        severity: 'critical',
        key: `tracked_env|${file}`,
        title: `${file} is committed to git`,
        evidence: `git ls-files lists ${file}`,
        file,
        fixKind: 'manual',
        fixHint: `Rotate every key in ${file} first, then run git rm --cached ${file} and add .env* to .gitignore.`,
        prodRisk:
          'Everyone with repo access (and its history) has these keys, even after the file is deleted.',
        details: { rule: 'tracked_env' },
      }),
    );
}

function gitignoreCoverage(root: string, envFiles: string[]): IssueDraft[] {
  const path = join(root, '.gitignore');
  const lines = existsSync(path) ? readFileSync(path, 'utf8').split(/\r?\n/) : null;
  const realNames = envFiles.map((f) => basename(f)).filter((n) => !ENV_TEMPLATE.test(n));
  const realEnv = realNames.length > 0;
  // Every real env file present, plus the two names most tools create later.
  const names = [...new Set(['.env', '.env.local', ...realNames])];
  const missing = names.filter((name) => lines === null || !isIgnored(lines, name));
  if (missing.length === 0) return [];
  return [
    finding('project_secrets', {
      type: 'secret',
      severity: realEnv ? 'high' : 'medium',
      key: 'gitignore_env',
      title:
        lines === null
          ? 'No .gitignore: .env files can be committed'
          : `.gitignore does not ignore ${missing.join(', ')}`,
      evidence:
        lines === null
          ? '.gitignore not found'
          : `.gitignore has no pattern matching ${missing.join(', ')}`,
      file: '.gitignore',
      fixKind: 'autofix',
      fixHint: 'Add ".env*" and "!.env.example" to .gitignore.',
      prodRisk: 'One git add . away from publishing every key in .env.',
      details: { rule: 'gitignore_env', env_present: realEnv },
    }),
  ];
}

/** Minimal gitignore matching for a root-level file name (globs, negation, leading slash). */
export function isIgnored(lines: readonly string[], name: string): boolean {
  let ignored = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const negate = line.startsWith('!');
    const pattern = (negate ? line.slice(1) : line).replace(/^\//, '').replace(/^\*\*\//, '');
    if (pattern.endsWith('/') || pattern.includes('/')) continue;
    const re = new RegExp(
      `^${pattern
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '[^/]*')
        .replace(/\?/g, '[^/]')}$`,
    );
    if (re.test(name)) ignored = !negate;
  }
  return ignored;
}

function templateValues(root: string, file: string): IssueDraft[] {
  const text = readText(root, file);
  if (text === null) return [];
  const out: IssueDraft[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m === null) return;
    const name = m[1] ?? '';
    const value = (m[2] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2');
    if (value === '' || isPlaceholder(value)) return;
    const keys = findKeys(value).filter((k) => k.cls === 'secret' || k.cls === 'token');
    if (keys.length === 0 && !(looksSecretName(name) && looksRandom(value))) return;
    out.push(
      finding('project_secrets', {
        type: 'secret',
        severity: 'high',
        key: `template_value|${file}|${name}`,
        title: `${file} holds a real-looking value for ${name}`,
        evidence: `${file}:${String(i + 1)} ${name}=[REDACTED]`,
        file,
        line: i + 1,
        fixKind: 'assisted',
        fixHint:
          'Replace the value with a placeholder such as FAKE_VALUE_EXAMPLE. If it was ever real, rotate it first.',
        prodRisk:
          'Example files are committed and copied around, so a real key here is a leaked key.',
        details: { rule: 'template_value' },
      }),
    );
  });
  return out;
}

function sourceSecrets(root: string, file: string): IssueDraft[] {
  const text = readText(root, file);
  if (text === null) return [];
  const matches = [...findKeys(text), ...findGenericSecrets(text)].filter(
    (m) => m.cls !== 'public',
  );
  return matches.map((m) => {
    const line = lineAt(text, m.index);
    const secret = m.cls === 'secret';
    return finding('project_secrets', {
      type: 'secret',
      severity: secret ? 'critical' : m.cls === 'token' ? 'high' : 'medium',
      key: `source|${m.rule}|${file}|${String(line)}`,
      title: `${m.label} hardcoded in ${file}`,
      evidence: `${file}:${String(line)} ${maskedSnippet(text, m)}`,
      file,
      line,
      fixKind: 'manual',
      fixHint: secret ? ROTATE_HINT : 'Load it from configuration instead of hardcoding it.',
      prodRisk: 'Hardcoded keys end up in git history and in every copy of the code.',
      details: { rule: m.rule },
    });
  });
}
