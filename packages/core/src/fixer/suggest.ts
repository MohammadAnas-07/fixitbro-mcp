import type { Issue } from '@fixitbro/shared';
import type { FileWindow } from '../files/fileReader.js';

export interface FixSuggestion {
  cause: string;
  /** Unified diff for the target line, or null when no safe edit is known. */
  diff: string | null;
  confidence: 'high' | 'medium' | 'low';
}

/** Rule-based suggestion from the error text and the code at the error line. Writes nothing. */
export function suggestFix(issue: Issue, window: FileWindow | null): FixSuggestion {
  const title = issue.title;
  const nullRead = /Cannot read propert(?:y|ies) of (undefined|null) \(reading '([^']+)'\)/.exec(
    title,
  );
  if (nullRead?.[2] !== undefined && window !== null) {
    const prop = nullRead[2];
    const fixed = addOptionalChain(window.targetText, prop);
    return {
      cause: `An object is ${String(nullRead[1])} when \`.${prop}\` is read on line ${String(window.line)}. Guard the access or make sure the data is loaded first.`,
      diff: fixed === null ? null : lineDiff(window, fixed),
      confidence: fixed === null ? 'low' : 'medium',
    };
  }
  const notDefined = /ReferenceError: (\S+) is not defined/.exec(title);
  if (notDefined?.[1] !== undefined) {
    return {
      cause: `\`${notDefined[1]}\` is used but never declared or imported. Check spelling or add the import.`,
      diff: null,
      confidence: 'low',
    };
  }
  const notFn = /TypeError: (\S+) is not a function/.exec(title);
  if (notFn?.[1] !== undefined) {
    return {
      cause: `\`${notFn[1]}\` is not a function at runtime. Check the import/export name and the value's type.`,
      diff: null,
      confidence: 'low',
    };
  }
  const kind = issue.details.kind;
  if (kind === 'module_not_found') {
    return {
      cause: 'A module cannot be resolved. Install the package or fix the import path.',
      diff: null,
      confidence: 'medium',
    };
  }
  if (kind === 'port_in_use') {
    return {
      cause: 'The dev server port is already in use. Stop the other process or change the port.',
      diff: null,
      confidence: 'high',
    };
  }
  if (kind === 'unhandled_rejection') {
    return {
      cause:
        'A promise rejected with no handler. Add `.catch()` or wrap the `await` in try/catch and handle the failure.',
      diff: null,
      confidence: 'low',
    };
  }
  return {
    cause: `Runtime error: ${title}. Inspect the marked line.`,
    diff: null,
    confidence: 'low',
  };
}

/** Turns the last `x.prop` on the line into `x?.prop`. Null when the line has no plain access. */
function addOptionalChain(line: string, prop: string): string | null {
  const re = new RegExp(`(?<![?])\\.${escape(prop)}\\b`, 'g');
  const matches = [...line.matchAll(re)];
  const last = matches.at(-1);
  if (last === undefined) return null;
  return `${line.slice(0, last.index)}?${line.slice(last.index)}`;
}

function lineDiff(window: FileWindow, replacement: string): string {
  const n = String(window.line);
  return [
    `--- a/${window.file}`,
    `+++ b/${window.file}`,
    `@@ -${n},1 +${n},1 @@`,
    `-${window.targetText}`,
    `+${replacement}`,
  ].join('\n');
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
