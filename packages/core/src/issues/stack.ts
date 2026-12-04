import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isBlockedPath, MAX_FILE_BYTES } from '../files/fileReader.js';
import { isInsideRoot, realPath, toProjectPath } from '../files/paths.js';

export interface Frame {
  fn: string | null;
  url: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
}

export interface SourceLocation {
  /** Root-relative, forward slashes. */
  file: string;
  line: number;
  column: number;
}

export interface MapContext {
  projectRoot: string;
  /** Origin of TARGET_URL; only its URLs map to project files. */
  targetOrigin: string;
}

const FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?\s*$/;

/** Parses V8 stack lines ("at fn (url:line:col)" / "at url:line:col"). */
export function parseStack(stack: string): Frame[] {
  return stack.split(/\r?\n/).flatMap((text) => {
    const m = FRAME.exec(text);
    if (m?.[2] === undefined) return [];
    return [{ fn: m[1] ?? null, url: m[2], line: Number(m[3]), column: Number(m[4]) }];
  });
}

/**
 * Maps a frame to a project file, or null ("unmapped") when the URL is not ours,
 * points outside root, or the file is bundled / source-mapped (lines would be wrong).
 */
export function mapFrame(frame: Frame, ctx: MapContext): SourceLocation | null {
  for (const candidate of candidatePaths(frame.url, ctx)) {
    const file = toSourceFile(candidate, ctx.projectRoot);
    if (file !== null) return { file, line: frame.line, column: frame.column };
  }
  return null;
}

/** First frame that maps into the project. */
export function firstMapped(frames: readonly Frame[], ctx: MapContext): SourceLocation | null {
  for (const frame of frames) {
    const loc = mapFrame(frame, ctx);
    if (loc !== null) return loc;
  }
  return null;
}

function candidatePaths(rawUrl: string, ctx: MapContext): string[] {
  if (rawUrl.startsWith('file:')) {
    try {
      return [fileURLToPath(rawUrl.replace(/[?#].*$/, ''))];
    } catch {
      // Malformed file URL: treat as unmapped.
      return [];
    }
  }
  if (/^https?:/.test(rawUrl)) {
    if (!URL.canParse(rawUrl)) return [];
    const url = new URL(rawUrl);
    if (url.origin !== ctx.targetOrigin) return [];
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      // Bad percent-encoding: unmapped.
      return [];
    }
    if (path.split('/').includes('..') || path.includes('\0')) return [];
    return [join(ctx.projectRoot, path), join(ctx.projectRoot, 'public', path)];
  }
  // Absolute paths in Node stacks (CommonJS); anything else (webpack-internal:, node:) is unmapped.
  return isAbsolute(rawUrl) ? [rawUrl] : [];
}

function toSourceFile(abs: string, root: string): string | null {
  if (!isInsideRoot(root, abs) || !existsSync(abs)) return null;
  const realRoot = realPath(root);
  const real = realPath(abs);
  if (!isInsideRoot(realRoot, real)) return null;
  const rel = toProjectPath(realRoot, real);
  if (isBlockedPath(rel)) return null;
  const stat = statSync(real);
  if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
  // Generated code: line numbers refer to the bundle, not the source.
  if (readFileSync(real, 'utf8').includes('//# sourceMappingURL=')) return null;
  return rel;
}
