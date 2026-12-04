import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FixRefusedError } from '../../errors.js';
import { isProtectedPath } from '../safety.js';

const HTML_ENTRIES = [
  'index.html',
  'public/index.html',
  'src/index.html',
  'app/index.html',
  'static/index.html',
];
const STATIC_DIRS = ['', 'public/', 'static/', 'src/'];

const isFile = (abs: string): boolean => existsSync(abs) && statSync(abs).isFile();

/** The project's single HTML entry (index.html). Refuses when there is none or more than one. */
export function htmlEntry(root: string): string {
  const found = HTML_ENTRIES.filter((p) => isFile(join(root, p)));
  if (found.length !== 1) {
    throw new FixRefusedError(
      found.length === 0
        ? 'No index.html found (framework-rendered pages need an AI patch).'
        : `More than one HTML entry (${found.join(', ')}); needs an AI patch.`,
    );
  }
  return found[0] as string;
}

/** The project file served at a same-origin route like "/app.js". Exactly one candidate or refuse. */
export function servedFile(root: string, route: string): string {
  const clean = decodeURIComponent(route.split(/[?#]/)[0] ?? '').replace(/^\/+/, '');
  if (clean === '' || clean.split('/').includes('..'))
    throw new FixRefusedError('Route does not map to a project file.');
  const found = STATIC_DIRS.map((d) => `${d}${clean}`).filter(
    (p) => !isProtectedPath(p) && isFile(join(root, p)),
  );
  if (found.length !== 1) {
    throw new FixRefusedError(
      found.length === 0
        ? `No source file found for ${route} (built or bundled output needs an AI patch).`
        : `${route} matches more than one file (${found.join(', ')}); needs an AI patch.`,
    );
  }
  return found[0] as string;
}

/** Top-level and src/ script files that are not protected and not too large, for detection. */
export function sourceFiles(root: string): string[] {
  const out: string[] = [];
  for (const dir of ['', 'src/', 'server/']) {
    if (!existsSync(join(root, dir))) continue;
    for (const name of readdirSync(join(root, dir))) {
      const path = `${dir}${name}`;
      if (/\.(?:[cm]?js|[cm]?ts)$/.test(name) && !isProtectedPath(path) && isFile(join(root, path)))
        out.push(path);
    }
  }
  return out;
}

/** Root-level config files matching one of the names. */
export function configFiles(root: string, names: readonly string[]): string[] {
  return names.filter((n) => isFile(join(root, n)));
}
