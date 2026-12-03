import { describe, expect, it } from 'vitest';
import { EventSchema } from './events.js';
import { IssueSchema } from './schemas.js';

const now = '2026-01-01T00:00:00.000Z';
const issue = {
  id: '6f1c3a2e-4b5d-4e6f-8a9b-0c1d2e3f4a5b',
  run_id: '7a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  fingerprint: 'console:src/app.ts:12:no-undef',
  type: 'console',
  severity: 'high',
  title: 'ReferenceError: foo is not defined',
  file: 'src/app.ts',
  line: 12,
  evidence_redacted: 'at src/app.ts:12',
  fix_kind: 'assisted',
  fix_hint: 'Read the code.',
  prod_risk: 'Users see the error.',
  status: 'found',
  count: 1,
  details: { kind: 'exception' },
  created_at: now,
  updated_at: now,
};

describe('schemas', () => {
  it('accepts a valid issue', () => {
    expect(IssueSchema.parse(issue)).toEqual(issue);
  });

  it('rejects unknown severity and status', () => {
    expect(IssueSchema.safeParse({ ...issue, severity: 'urgent' }).success).toBe(false);
    expect(IssueSchema.safeParse({ ...issue, status: 'done' }).success).toBe(false);
  });

  it('parses events by type', () => {
    expect(EventSchema.parse({ type: 'issue.found', issue }).type).toBe('issue.found');
    const offline = {
      type: 'target.offline',
      target_url: 'http://localhost:3000',
      reason: 'ECONNREFUSED',
    };
    expect(EventSchema.parse(offline)).toEqual(offline);
  });

  it('rejects non-local targets and unknown event types', () => {
    const remote = { type: 'target.offline', target_url: 'https://example.com', reason: 'x' };
    expect(EventSchema.safeParse(remote).success).toBe(false);
    expect(EventSchema.safeParse({ type: 'issue.deleted', issue }).success).toBe(false);
  });
});
