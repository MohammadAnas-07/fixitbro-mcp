import type { FixItBroEvent } from '@fixitbro/shared';

export type EventType = FixItBroEvent['type'];
export type EventOf<T extends EventType> = Extract<FixItBroEvent, { type: T }>;
type Handler<T extends EventType> = (event: EventOf<T>) => void;

/** Typed in-process event bus. A throwing handler is reported, never breaks the emitter. */
export class EventBus {
  private readonly handlers = new Map<EventType, Set<(event: FixItBroEvent) => void>>();

  constructor(private readonly onHandlerError: (error: unknown) => void) {}

  on<T extends EventType>(type: T, handler: Handler<T>): () => void {
    const set = this.handlers.get(type) ?? new Set();
    const wrapped = handler as (event: FixItBroEvent) => void;
    set.add(wrapped);
    this.handlers.set(type, set);
    return () => set.delete(wrapped);
  }

  emit(event: FixItBroEvent): void {
    for (const handler of this.handlers.get(event.type) ?? []) {
      try {
        handler(event);
      } catch (error) {
        this.onHandlerError(error);
      }
    }
  }
}
