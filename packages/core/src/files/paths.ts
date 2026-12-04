import { realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';

/** True when `abs` is strictly inside `root` (case-insensitive on Windows via path.relative). */
export function isInsideRoot(root: string, abs: string): boolean {
  const rel = relative(root, abs);
  if (rel === '' || isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`);
}

/** Root-relative path with forward slashes, for display and storage. */
export function toProjectPath(root: string, abs: string): string {
  return relative(root, abs).split(sep).join('/');
}

/** Absolute in either POSIX or Windows form (drive letter, UNC, `\\?\`, leading slash). */
export function looksAbsolute(path: string): boolean {
  return /^(?:[a-zA-Z]:|[\\/])/.test(path);
}

// CON, NUL, COM1... open a device on Windows whatever the extension (`nul.txt`).
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\.|$)/i;
// 8.3 short names (`PNPM-L~1.YAM`) alias a long name that the protected-name checks would catch.
const SHORT_NAME = /~\d/;
// eslint-disable-next-line no-control-regex -- control characters are what this rejects.
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * Why a root-relative path from outside (AI client, stack trace, HTTP) is unsafe, or null. Lexical
 * only; callers still resolve, realpath and check containment. Rejects absolute, UNC and `\\?\`
 * paths, `..`, `:` (NTFS alternate data streams like `a.txt::$DATA`, drive-relative `C:x`),
 * reserved device names, 8.3 short names and trailing dots or spaces (Windows drops them, so
 * `.env.` would open `.env`).
 */
export function unsafePathReason(path: string): string | null {
  if (path.trim() === '' || CONTROL.test(path)) return 'Path is invalid.';
  if (looksAbsolute(path)) return 'File is outside PROJECT_ROOT.';
  if (path.includes(':')) return 'Path is invalid (no drive letters or alternate data streams).';
  for (const segment of path.split(/[\\/]/)) {
    if (segment === '..') return 'File is outside PROJECT_ROOT.';
    if (segment === '' || segment === '.') continue;
    if (/[. ]$/.test(segment)) return 'Path is invalid (trailing dot or space).';
    if (RESERVED.test(segment)) return 'Path is invalid (reserved device name).';
    if (SHORT_NAME.test(segment)) return 'Path is invalid (use the long file name).';
  }
  return null;
}

/**
 * Forward slashes only. A Windows AI client sends `src\app.js`; on POSIX that would be one literal
 * file name. Call after unsafePathReason and before resolve.
 */
export function normalizeProjectPath(path: string): string {
  return path.replaceAll('\\', '/');
}

/** Root-relative path segments, lower-cased: Windows and macOS match names case-insensitively. */
export function pathSegments(projectPath: string): string[] {
  return projectPath.toLowerCase().split(/[\\/]/);
}

/**
 * Canonical real path: resolves symlinks, junctions and (on Windows) 8.3 short names and letter
 * case, so the root and a file inside it compare in the same form.
 */
export function realPath(path: string): string {
  return realpathSync.native(path);
}
