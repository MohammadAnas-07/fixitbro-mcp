import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { redact } from '@fixitbro/shared';
import { FixItBroError } from '../errors.js';
import {
  isInsideRoot,
  normalizeProjectPath,
  pathSegments,
  realPath,
  toProjectPath,
  unsafePathReason,
} from './paths.js';

export const MAX_FILE_BYTES = 200 * 1024;
const BLOCKED_DIRS = new Set(['.git', 'node_modules', '.fixitbro']);
const BLOCKED_NAME =
  /^\.env|\.(?:pem|key|p12|pfx|crt|cer|der|jks|keystore)$|^id_(?:rsa|dsa|ecdsa|ed25519)/i;

export interface FileWindow {
  /** Root-relative, forward slashes. */
  file: string;
  startLine: number;
  endLine: number;
  /** Target line (clamped to the file). */
  line: number;
  totalLines: number;
  /** Numbered, redacted code; the target line is marked with `>`. */
  code: string;
  /** Unredacted target line, for building a fix. Never sent out unredacted. */
  targetText: string;
}

/** Blocks secrets, VCS data, dependencies and FixItBro's own store. */
export function isBlockedPath(projectPath: string): boolean {
  const parts = pathSegments(projectPath);
  return parts.some((p) => BLOCKED_DIRS.has(p)) || BLOCKED_NAME.test(basename(projectPath));
}

/** Resolves a root-relative path to a real file inside root, or throws a FixItBroError. */
export function resolveProjectFile(root: string, path: string): string {
  const unsafe = unsafePathReason(path);
  if (unsafe !== null) throw new FixItBroError(unsafe);
  const abs = resolve(root, normalizeProjectPath(path));
  if (!isInsideRoot(root, abs)) throw new FixItBroError('File is outside PROJECT_ROOT.');
  if (isBlockedPath(toProjectPath(root, abs)))
    throw new FixItBroError('File is blocked for reading.');
  if (!existsSync(abs)) throw new FixItBroError('File not found.');
  const realRoot = realPath(root);
  const real = realPath(abs);
  if (!isInsideRoot(realRoot, real)) throw new FixItBroError('File is outside PROJECT_ROOT.');
  if (isBlockedPath(toProjectPath(realRoot, real)))
    throw new FixItBroError('File is blocked for reading.');
  const stat = statSync(real);
  if (!stat.isFile()) throw new FixItBroError('File not found.');
  if (stat.size > MAX_FILE_BYTES)
    throw new FixItBroError('File is too large to read (over 200 KB).');
  return real;
}

/** Reads a window of `radius` lines around `line` from a file inside root. */
export function readProjectFile(root: string, path: string, line: number, radius = 10): FileWindow {
  const real = resolveProjectFile(root, path);
  const lines = readFileSync(real, 'utf8').split(/\r?\n/);
  const target = Math.min(Math.max(1, line), lines.length);
  const startLine = Math.max(1, target - radius);
  const endLine = Math.min(lines.length, target + radius);
  const width = String(endLine).length;
  const code = lines
    .slice(startLine - 1, endLine)
    .map((text, i) => {
      const n = startLine + i;
      return `${n === target ? '>' : ' '} ${String(n).padStart(width)} | ${text}`;
    })
    .join('\n');
  return {
    file: toProjectPath(root, real),
    startLine,
    endLine,
    line: target,
    totalLines: lines.length,
    code: redact(code),
    targetText: lines[target - 1] ?? '',
  };
}
