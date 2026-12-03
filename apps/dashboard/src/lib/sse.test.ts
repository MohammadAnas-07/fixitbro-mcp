import { describe, expect, it } from 'vitest';
import { parseSse } from './sse';

describe('parseSse', () => {
  it('splits complete frames and keeps the partial tail', () => {
    const { frames, rest } = parseSse('id: 1\ndata: {"a":1}\n\n: ping\n\nid: 2\nda');
    expect(frames).toEqual([{ id: '1', event: 'message', data: '{"a":1}' }]);
    expect(rest).toBe('id: 2\nda');
  });

  it('handles CRLF, named events, multi-line data and comments', () => {
    const { frames } = parseSse('event: reset\r\ndata: {}\r\n\r\ndata: a\ndata: b\n\n');
    expect(frames).toEqual([
      { id: undefined, event: 'reset', data: '{}' },
      { id: undefined, event: 'message', data: 'a\nb' },
    ]);
  });

  it('ignores frames with no data (retry, comments)', () => {
    expect(parseSse('retry: 2000\n\n: ping\n\n').frames).toEqual([]);
  });
});
