import { EventEmitter } from 'node:events';
import type { CDPSession } from 'playwright';
import { describe, expect, it } from 'vitest';
import { ConsoleCollector } from './console.js';

describe('ConsoleCollector', () => {
  it('caps attacker-sized messages, stacks and frame lists', () => {
    const cdp = new EventEmitter();
    const c = new ConsoleCollector(() => undefined);
    c.attach(cdp as unknown as CDPSession);
    const huge = 'A'.repeat(5_000_000);
    const frames = Array.from({ length: 5000 }, () => ({
      functionName: 'f',
      url: 'http://127.0.0.1/app.js',
      lineNumber: 1,
      columnNumber: 1,
    }));
    cdp.emit('Runtime.consoleAPICalled', {
      type: 'error',
      args: [{ type: 'string', value: huge }],
      stackTrace: { callFrames: frames },
    });
    cdp.emit('Runtime.exceptionThrown', {
      exceptionDetails: { text: 'Uncaught', exception: { type: 'object', description: huge } },
    });
    const [log, thrown] = c.drain();
    expect(log?.message.length).toBeLessThanOrEqual(4000);
    expect(log?.frames.length).toBeLessThanOrEqual(50);
    expect(thrown?.stack?.length).toBeLessThanOrEqual(16_000);
  });
});
