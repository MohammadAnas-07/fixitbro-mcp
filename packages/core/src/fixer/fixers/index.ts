import type { Issue } from '@fixitbro/shared';
import { isLeakedSecret } from '../safety.js';
import { CODE_FIXERS } from './code.js';
import { HTML_FIXERS } from './html.js';
import type { Fixer } from './types.js';

export const FIXERS: readonly Fixer[] = [...HTML_FIXERS, ...CODE_FIXERS];

/** The deterministic fixer for an issue, or null. Leaked secrets never get one. */
export function fixerFor(issue: Issue): Fixer | null {
  if (isLeakedSecret(issue)) return null;
  return FIXERS.find((f) => f.matches(issue)) ?? null;
}

export type { Fixer, PlanDraft, PlannedEdit } from './types.js';
