import type { FixRisk, Issue } from '@fixitbro/shared';
import { FixRefusedError } from '../../errors.js';
import type { TextEdit } from '../edits.js';
import { readEditable, type EditableFile } from '../safety.js';

/** One exact-match replacement in one file, pinned to the file hash it was planned from. */
export interface PlannedEdit extends TextEdit {
  path: string;
  baseHash: string;
}

export interface PlanDraft {
  edits: PlannedEdit[];
  summary: string;
  risk: FixRisk;
  /** Placeholder or guessed content a person should check. */
  needsReview: boolean;
}

export interface Fixer {
  id: string;
  matches: (issue: Issue) => boolean;
  /** Throws FixRefusedError when the change is not clearly safe (then it needs an AI patch). */
  plan: (issue: Issue, root: string) => PlanDraft;
  /**
   * The change only takes effect after a dev-server restart or a production build (server code,
   * build config). A re-scan that still sees the issue does not roll it back; new High/Critical
   * issues or a failing VERIFY_COMMAND still do.
   */
  needsRestart?: true;
}

export const ruleOf = (issue: Issue): string | null => {
  const rule = issue.details['rule'];
  return typeof rule === 'string' ? rule : null;
};

export const scannerOf = (issue: Issue): string | null => {
  const scanner = issue.details['scanner'];
  return typeof scanner === 'string' ? scanner : null;
};

export const matchRule =
  (scanner: string, ...rules: string[]) =>
  (issue: Issue): boolean =>
    scannerOf(issue) === scanner && rules.includes(ruleOf(issue) ?? '');

/** Reads a file and turns text edits into planned edits pinned to its current hash. */
export function editsFor(file: EditableFile, edits: readonly TextEdit[]): PlannedEdit[] {
  return edits.map((e) => ({ path: file.path, baseHash: file.hash, ...e }));
}

export function readExisting(root: string, path: string): EditableFile & { text: string } {
  const file = readEditable(root, path);
  if (file.text === null) throw new FixRefusedError(`${path} does not exist.`);
  return { ...file, text: file.text };
}
