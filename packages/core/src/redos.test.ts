import { describe, expect, it } from 'vitest';
import { audit, regexLiterals } from '../../../scripts/regex-audit.mjs';

const ROOTS = [
  'packages/core/src',
  'packages/shared/src',
  'packages/mcp-server/src',
  'apps/dashboard/src',
];

describe('regex safety (ReDoS)', () => {
  it('every regex in the sources runs under 100 ms on 20k-char pathological input', () => {
    expect(regexLiterals(ROOTS).length).toBeGreaterThan(100);
    audit(ROOTS, 2000); // Warm-up: JIT and file parsing.
    expect(audit(ROOTS)).toEqual([]);
  }, 120_000);
});
