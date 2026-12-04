import type { ServerResponse } from 'node:http';
import { EventSchema, redactValue, type FixItBroEvent } from '@fixitbro/shared';

const BUFFER_SIZE = 500;

interface Entry {
  id: number;
  data: string;
}

/**
 * Server-sent events with numbered ids. Keeps the last BUFFER_SIZE events so a client
 * that reconnects with Last-Event-ID gets what it missed; if that id is unknown, it gets
 * a `reset` event and refetches /api/state.
 */
/**
 * Bytes a client may have queued and unsent. A tab that stopped reading (asleep, frozen) is
 * dropped; it reconnects with Last-Event-ID and gets a replay or a reset.
 */
export const MAX_QUEUED_BYTES = 1024 * 1024;

export class EventStream {
  private readonly buffer: Entry[] = [];
  private readonly clients = new Set<ServerResponse>();
  private nextId = 1;
  private readonly timer: NodeJS.Timeout;

  constructor(
    private readonly maxClients: number,
    heartbeatMs: number,
  ) {
    this.timer = setInterval(() => {
      for (const res of this.clients) this.send(res, ': ping\n\n');
    }, heartbeatMs);
    this.timer.unref();
  }

  get lastId(): number {
    return this.nextId - 1;
  }

  get clientCount(): number {
    return this.clients.size;
  }

  get full(): boolean {
    return this.clients.size >= this.maxClients;
  }

  /** Validated and redacted before it is numbered; invalid events are dropped. */
  publish(event: FixItBroEvent): boolean {
    const parsed = EventSchema.safeParse(redactValue(event));
    if (!parsed.success) return false;
    const entry = { id: this.nextId++, data: JSON.stringify(parsed.data) };
    this.buffer.push(entry);
    if (this.buffer.length > BUFFER_SIZE) this.buffer.shift();
    for (const res of this.clients) this.send(res, frame(entry));
    return true;
  }

  attach(res: ServerResponse, lastEventId: string | undefined): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    this.replay(res, lastEventId);
    this.clients.add(res);
    res.on('close', () => this.clients.delete(res));
  }

  close(): void {
    clearInterval(this.timer);
    for (const res of this.clients) res.end();
    this.clients.clear();
  }

  /** Writes, or drops a client whose unsent queue is over MAX_QUEUED_BYTES (backpressure). */
  private send(res: ServerResponse, text: string): void {
    if (res.writableLength > MAX_QUEUED_BYTES) {
      this.clients.delete(res);
      res.destroy();
      return;
    }
    res.write(text);
  }

  private replay(res: ServerResponse, lastEventId: string | undefined): void {
    if (lastEventId === undefined || !/^\d{1,15}$/.test(lastEventId)) return;
    const last = Number(lastEventId);
    const oldest = this.buffer[0]?.id ?? this.nextId;
    if (last > this.lastId || last < oldest - 1) {
      res.write('event: reset\ndata: {}\n\n');
      return;
    }
    for (const entry of this.buffer) if (entry.id > last) res.write(frame(entry));
  }
}

function frame(entry: Entry): string {
  return `id: ${String(entry.id)}\ndata: ${entry.data}\n\n`;
}
