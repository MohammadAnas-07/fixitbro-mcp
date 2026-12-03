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

/** Absolute in either POSIX or Windows form (drive letter, UNC, leading slash). */
export function looksAbsolute(path: string): boolean {
  return /^(?:[a-zA-Z]:|[\\/])/.test(path);
}
