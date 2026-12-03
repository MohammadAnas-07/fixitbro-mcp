import { readFile, realpath } from 'node:fs/promises';
import { extname, join, relative, isAbsolute } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

export interface StaticFile {
  body: Buffer;
  type: string;
}

/**
 * Resolves a URL path to a file inside `root` (realpath; no `..`, dotfiles or symlinks out).
 * Paths without an extension are client routes and get index.html.
 */
export async function readStatic(root: string, urlPath: string): Promise<StaticFile | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.split('/').some((p) => p.startsWith('.'))) return null;
  const ext = extname(decoded);
  const file = ext === '' ? 'index.html' : decoded.replace(/^\/+/, '');
  const type = TYPES[ext === '' ? '.html' : ext];
  if (type === undefined) return null;
  try {
    const realRoot = await realpath(root);
    const real = await realpath(join(realRoot, file));
    const rel = relative(realRoot, real);
    if (rel.startsWith('..') || isAbsolute(rel)) return null;
    return { body: await readFile(real), type };
  } catch {
    // Missing file (or unreadable dir): plain 404.
    return null;
  }
}
