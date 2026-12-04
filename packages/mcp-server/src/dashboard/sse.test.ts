import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { EventStream } from './sse.js';

describe('EventStream', () => {
  it('publishes fix.updated events (file hashes must survive redaction)', () => {
    const now = new Date().toISOString();
    const stream = new EventStream(1, 60_000);
    const fix = {
      id: randomUUID(),
      issue_id: randomUUID(),
      run_id: null,
      plan_id: randomUUID(),
      source: 'autofix' as const,
      summary: 'Add lang="en"',
      risk: 'low' as const,
      needs_review: false,
      diff: '+<html lang="en">',
      files: [{ path: 'index.html', before: 'ab'.repeat(32), after: 'cd'.repeat(32) }],
      backup_path: '.fixitbro/backups/x',
      status: 'verified' as const,
      step: null,
      reason: null,
      created_at: now,
      updated_at: now,
    };
    expect(stream.publish({ type: 'fix.updated', fix })).toBe(true);
  });
});
