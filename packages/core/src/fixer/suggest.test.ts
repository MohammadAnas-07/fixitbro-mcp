import type { Issue } from '@fixitbro/shared';
import { describe, expect, it } from 'vitest';
import type { FileWindow } from '../files/fileReader.js';
import { suggestFix } from './suggest.js';

const issue = (title: string, kind = 'uncaught_exception'): Issue => ({
  id: '6f1c3a2e-4b5d-4e6f-8a9b-0c1d2e3f4a5b',
  run_id: '7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  fingerprint: 'x',
  type: 'console',
  severity: 'high',
  title,
  file: 'app.js',
  line: 5,
  evidence_redacted: '',
  fix_kind: 'assisted',
  fix_hint: 'Read the code.',
  prod_risk: 'Users see the error.',
  status: 'found',
  count: 1,
  details: { kind },
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
});
const window = (targetText: string): FileWindow => ({
  file: 'app.js',
  startLine: 1,
  endLine: 9,
  line: 5,
  totalLines: 9,
  code: '',
  targetText,
});

describe('suggestFix', () => {
  it('adds optional chaining for a property read on undefined', () => {
    const fix = suggestFix(
      issue("TypeError: Cannot read properties of undefined (reading 'name')"),
      window('  el.textContent = user.profile.name;'),
    );
    expect(fix.confidence).toBe('medium');
    expect(fix.diff).toBe(
      '--- a/app.js\n+++ b/app.js\n@@ -5,1 +5,1 @@\n-  el.textContent = user.profile.name;\n+  el.textContent = user.profile?.name;',
    );
  });

  it('gives a cause without a diff when the access is not on the line', () => {
    const fix = suggestFix(
      issue("TypeError: Cannot read properties of null (reading 'x')"),
      window('foo();'),
    );
    expect(fix).toMatchObject({ diff: null, confidence: 'low' });
  });

  it('explains port and module errors', () => {
    expect(suggestFix(issue('Error: listen EADDRINUSE', 'port_in_use'), null).confidence).toBe(
      'high',
    );
    expect(
      suggestFix(issue("Error: Cannot find module 'x'", 'module_not_found'), null).cause,
    ).toMatch(/Install/);
  });
});
