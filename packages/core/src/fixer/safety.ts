import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import type { Issue } from '@fixitbro/shared';
import { FixRefusedError } from '../errors.js';
import { MAX_FILE_BYTES } from '../files/fileReader.js';
import {
  isInsideRoot,
  normalizeProjectPath,
  pathSegments,
  realPath,
  toProjectPath,
  unsafePathReason,
} from '../files/paths.js';

/** Most files one fix or one fix_all run may change. */
export const MAX_FIX_FILES = 25;

export const ROTATE_FIRST =
  'FixItBro never auto-fixes a leaked secret. Rotate the key first (it is already exposed), then move it to server env (an untracked .env or a secret manager). Purge it from git history by hand if it was committed.';

const PROTECTED_DIRS = new Set([
  '.git',
  'node_modules',
  '.fixitbro',
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.output',
  '.vercel',
  'coverage',
]);
const PROTECTED_NAME =
  /^\.env|\.(?:pem|key|p12|pfx|crt|cer|der|jks|keystore)$|^id_(?:rsa|dsa|ecdsa|ed25519)|^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|composer\.lock|Gemfile\.lock|Cargo\.lock|poetry\.lock)$/i;

/** Secrets, lockfiles, VCS data, dependencies, build output and FixItBro's own store. */
export function isProtectedPath(projectPath: string): boolean {
  const parts = pathSegments(projectPath);
  return parts.some((p) => PROTECTED_DIRS.has(p)) || PROTECTED_NAME.test(basename(projectPath));
}

export interface WritableFile {
  abs: string;
  /** Root-relative, forward slashes. */
  path: string;
  exists: boolean;
}

/**
 * Resolves a root-relative path FixItBro may write: inside PROJECT_ROOT after realpath (no traversal,
 * no symlink escape), not protected, at most 200 KB. A missing file is allowed if its folder exists.
 */
export function resolveWritable(root: string, path: string): WritableFile {
  const unsafe = unsafePathReason(path);
  if (unsafe !== null) throw new FixRefusedError(unsafe);
  const abs = resolve(root, normalizeProjectPath(path));
  if (!isInsideRoot(root, abs)) throw new FixRefusedError('File is outside PROJECT_ROOT.');
  refuseProtected(toProjectPath(root, abs));
  const exists = existsSync(abs);
  const realRoot = realPath(root);
  // A missing file: its folder must be real and inside root.
  const real = exists ? realPath(abs) : resolve(realDir(realRoot, dirname(abs)), basename(abs));
  if (!isInsideRoot(realRoot, real)) throw new FixRefusedError('File is outside PROJECT_ROOT.');
  refuseProtected(toProjectPath(realRoot, real));
  if (exists) {
    const stat = statSync(real);
    if (!stat.isFile()) throw new FixRefusedError('Not a regular file.');
    if (stat.size > MAX_FILE_BYTES)
      throw new FixRefusedError('File is over 200 KB; FixItBro does not edit it.');
  }
  return { abs: real, path: toProjectPath(realRoot, real), exists };
}

function refuseProtected(path: string): void {
  if (isProtectedPath(path))
    throw new FixRefusedError(`${path} is protected; FixItBro never edits it.`);
}

function realDir(root: string, dir: string): string {
  if (!existsSync(dir)) throw new FixRefusedError('Folder does not exist.');
  const real = realPath(dir);
  if (real !== root && !isInsideRoot(root, real))
    throw new FixRefusedError('File is outside PROJECT_ROOT.');
  return real;
}

export function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Hash of a file that does not exist (create edits). */
export const ABSENT_HASH = sha256('');

const SAFE_SECRET_RULES = new Set(['gitignore_env', 'storage_token']);

/** A key or credential that already leaked. Never auto-fixed, never patched through apply_fix. */
export function isLeakedSecret(issue: Pick<Issue, 'type' | 'details'>): boolean {
  const rule = issue.details['rule'];
  return issue.type === 'secret' && !(typeof rule === 'string' && SAFE_SECRET_RULES.has(rule));
}

export interface EditableFile extends WritableFile {
  /** null when the file does not exist yet. */
  text: string | null;
  /** sha256 of the bytes on disk (ABSENT_HASH when missing). */
  hash: string;
}

/** resolveWritable + read. Refuses files that are not valid UTF-8 (the encoding must survive). */
export function readEditable(root: string, path: string): EditableFile {
  const file = resolveWritable(root, path);
  if (!file.exists) return { ...file, text: null, hash: ABSENT_HASH };
  const bytes = readFileSync(file.abs);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes))
    throw new FixRefusedError(`${file.path} is not UTF-8 text; FixItBro does not edit it.`);
  return { ...file, text, hash: sha256(bytes) };
}
