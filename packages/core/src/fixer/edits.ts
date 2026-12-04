import { createTwoFilesPatch } from 'diff';
import { FixRefusedError } from '../errors.js';

export interface TextEdit {
  /** Exact text to replace; must occur exactly once. Empty only to create a missing file. */
  find: string;
  replace: string;
}

export function eolOf(text: string): '\r\n' | '\n' {
  return /\r\n/.test(text) && !/(?<!\r)\n/.test(text) ? '\r\n' : '\n';
}

function toEol(text: string, eol: string): string {
  return text.replace(/\r?\n/g, eol);
}

/**
 * Applies exact-match edits in order. `content` null means the file does not exist yet.
 * Find and replace are converted to the file's line ending, so CRLF files stay CRLF.
 */
export function applyEdits(content: string | null, edits: readonly TextEdit[]): string {
  let text = content;
  for (const edit of edits) {
    if (text === null || (text === '' && edit.find === '')) {
      if (edit.find !== '') throw new FixRefusedError('File does not exist.');
      text = edit.replace;
      continue;
    }
    const eol = eolOf(text);
    const find = toEol(edit.find, eol);
    if (find === '') throw new FixRefusedError('Edit has an empty find.');
    const count = occurrences(text, find);
    if (count !== 1) {
      throw new FixRefusedError(
        `Edit text matches ${String(count)} times (must match exactly once); re-plan.`,
      );
    }
    const at = text.indexOf(find);
    text = text.slice(0, at) + toEol(edit.replace, eol) + text.slice(at + find.length);
  }
  if (text === null) throw new FixRefusedError('No edits.');
  return text;
}

function occurrences(text: string, find: string): number {
  let count = 0;
  for (let i = text.indexOf(find); i !== -1; i = text.indexOf(find, i + 1)) count += 1;
  return count;
}

/**
 * Turns "replace text[start, end) with `replacement`" into an exact-match edit whose find is the
 * smallest run of whole lines around the range that occurs exactly once (grows up, then down).
 */
export function spliceEdit(
  text: string,
  start: number,
  end: number,
  replacement: string,
): TextEdit {
  const { from, to } = uniqueSpan(text, start, end);
  return {
    find: text.slice(from, to),
    replace: text.slice(from, start) + replacement + text.slice(end, to),
  };
}

function uniqueSpan(text: string, start: number, end: number): { from: number; to: number } {
  let from = text.lastIndexOf('\n', start - 1) + 1;
  let to = end;
  if (to < text.length && (to === from || text[to - 1] !== '\n')) to = lineEnd(text, to);
  for (;;) {
    if (to > from && occurrences(text, text.slice(from, to)) === 1) return { from, to };
    if (from > 0) from = text.lastIndexOf('\n', from - 2) + 1;
    else if (to < text.length) to = lineEnd(text, to);
    else throw new FixRefusedError('Could not build a unique edit.');
  }
}

/** Index just past the newline that ends the line containing (or starting at) `at`. */
function lineEnd(text: string, at: number): number {
  const nl = text.indexOf('\n', at);
  return nl === -1 ? text.length : nl + 1;
}

/** Unified diff (3 lines of context) with a/ b/ headers. */
export function unifiedDiff(path: string, before: string, after: string): string {
  const patch = createTwoFilesPatch(`a/${path}`, `b/${path}`, before, after, '', '', {
    context: 3,
  });
  // Drop jsdiff's "Index:" / "====" preamble; keep ---/+++ and hunks.
  return patch.slice(patch.indexOf('--- '));
}
