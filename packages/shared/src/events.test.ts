import { describe, expect, it } from 'vitest';
import { EventSchema } from './events.js';

describe('EventSchema tool.called', () => {
  it('accepts a tool name, status and time, nothing else', () => {
    const at = new Date().toISOString();
    expect(
      EventSchema.safeParse({ type: 'tool.called', tool: 'scan_seo', status: 'started', at })
        .success,
    ).toBe(true);
    expect(
      EventSchema.safeParse({ type: 'tool.called', tool: 'Bad Name!', status: 'ok', at }).success,
    ).toBe(false);
  });
});
