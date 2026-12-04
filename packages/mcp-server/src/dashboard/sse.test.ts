import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { EventStream, MAX_QUEUED_BYTES } from './sse.js';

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

  it('drops a client that stops reading (backpressure) and keeps serving the others', () => {
    const stream = new EventStream(5, 60_000);
    const fake = (stuck: boolean) => {
      const res = new EventEmitter() as EventEmitter & Record<string, unknown>;
      let queued = 0;
      Object.assign(res, {
        writeHead: () => res,
        write: (chunk: string) => {
          if (stuck) queued += chunk.length;
          return !stuck;
        },
        end: () => undefined,
        destroy: () => {
          res.emit('close');
        },
      });
      Object.defineProperty(res, 'writableLength', { get: () => queued });
      return res as unknown as ServerResponse;
    };
    const slow = fake(true);
    const ok = fake(false);
    stream.attach(slow, undefined);
    stream.attach(ok, undefined);
    const big = {
      type: 'tool.called' as const,
      tool: 'x'.repeat(60),
      status: 'ok' as const,
      at: new Date().toISOString(),
    };
    for (let i = 0; i < 50_000 && stream.clientCount === 2; i++) stream.publish(big);
    expect(stream.clientCount).toBe(1);
    expect(slow.writableLength).toBeLessThanOrEqual(MAX_QUEUED_BYTES + 1000);
    stream.close();
  });
});
