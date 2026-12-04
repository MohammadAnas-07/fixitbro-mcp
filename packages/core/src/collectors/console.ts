import type { CDPSession } from 'playwright';
import { z } from 'zod';
import type { RawConsoleEvent } from '../issues/raw.js';
import type { Frame } from '../issues/stack.js';

const RemoteObject = z.looseObject({
  type: z.string(),
  value: z.unknown().optional(),
  description: z.string().optional(),
});
const StackTrace = z.looseObject({
  callFrames: z.array(
    z.looseObject({
      functionName: z.string(),
      url: z.string(),
      lineNumber: z.number(),
      columnNumber: z.number(),
    }),
  ),
});
const ConsoleApiCalled = z.looseObject({
  type: z.string(),
  args: z.array(RemoteObject),
  stackTrace: StackTrace.optional(),
});
const ExceptionThrown = z.looseObject({
  exceptionDetails: z.looseObject({
    text: z.string(),
    stackTrace: StackTrace.optional(),
    exception: RemoteObject.optional(),
  }),
});

const MAX_EVENTS = 500;
/** Page text is attacker-sized: cap it before any regex, redactor or store sees it. */
const MAX_MESSAGE = 4000;
const MAX_STACK = 16_000;
const MAX_FRAMES = 50;

/**
 * Console errors, uncaught exceptions and unhandled rejections via CDP Runtime.
 * consoleAPICalled only covers page console.* calls, so browser network noise
 * ("Failed to load resource", CORS) stays with the network collector.
 */
export class ConsoleCollector {
  private events: RawConsoleEvent[] = [];

  constructor(private readonly onInvalid: (what: string) => void) {}

  attach(cdp: CDPSession): void {
    cdp.on('Runtime.consoleAPICalled', (raw) => {
      const p = ConsoleApiCalled.safeParse(raw);
      if (!p.success) {
        this.onInvalid('Runtime.consoleAPICalled');
        return;
      }
      if (p.data.type !== 'error' && p.data.type !== 'assert') return;
      this.push({
        source: 'console',
        kind: 'console_error',
        message: p.data.args.map(formatArg).join(' '),
        frames: toFrames(p.data.stackTrace),
        stack: null,
      });
    });
    cdp.on('Runtime.exceptionThrown', (raw) => {
      const p = ExceptionThrown.safeParse(raw);
      if (!p.success) {
        this.onInvalid('Runtime.exceptionThrown');
        return;
      }
      const d = p.data.exceptionDetails;
      const description = d.exception?.description;
      this.push({
        source: 'console',
        kind: d.text.includes('(in promise)') ? 'unhandled_rejection' : 'uncaught_exception',
        message: description?.split('\n')[0] ?? (d.exception ? formatArg(d.exception) : d.text),
        frames: toFrames(d.stackTrace),
        stack: description ?? null,
      });
    });
  }

  reset(): void {
    this.events = [];
  }

  drain(): RawConsoleEvent[] {
    return [...this.events];
  }

  private push(event: RawConsoleEvent): void {
    if (this.events.length >= MAX_EVENTS) return;
    this.events.push({
      ...event,
      message: event.message.slice(0, MAX_MESSAGE),
      stack: event.stack?.slice(0, MAX_STACK) ?? null,
      frames: event.frames.slice(0, MAX_FRAMES),
    });
  }
}

function formatArg(arg: z.infer<typeof RemoteObject>): string {
  if (arg.value !== undefined)
    return typeof arg.value === 'string' ? arg.value : JSON.stringify(arg.value);
  return arg.description ?? arg.type;
}

function toFrames(trace: z.infer<typeof StackTrace> | undefined): Frame[] {
  return (trace?.callFrames ?? []).map((f) => ({
    fn: f.functionName || null,
    url: f.url,
    line: f.lineNumber + 1,
    column: f.columnNumber + 1,
  }));
}
