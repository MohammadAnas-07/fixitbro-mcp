import { TargetUnreachableError } from '../errors.js';

/**
 * Circuit breaker for the target. After `threshold` consecutive unreachable results it opens:
 * calls fail fast with "target unavailable" until the backoff passes, then one trial call is let
 * through (half-open). Each failed trial doubles the backoff up to `maxMs`; a success closes it.
 */
export class TargetBreaker {
  private failures = 0;
  private openUntil = 0;
  private backoffMs: number;

  constructor(
    private readonly opts: { threshold: number; baseMs: number; maxMs: number },
    private readonly now: () => number = Date.now,
  ) {
    this.backoffMs = opts.baseMs;
  }

  get open(): boolean {
    return this.failures >= this.opts.threshold && this.now() < this.openUntil;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.open) {
      const secs = Math.ceil((this.openUntil - this.now()) / 1000);
      throw new TargetUnreachableError(
        `Target unavailable (failed ${String(this.failures)} times in a row). Retrying in ${String(secs)}s; start the dev server.`,
      );
    }
    try {
      const result = await fn();
      this.reset();
      return result;
    } catch (error) {
      if (error instanceof TargetUnreachableError) this.trip();
      throw error;
    }
  }

  /** Closes the breaker now (the target was seen answering). */
  reset(): void {
    this.failures = 0;
    this.openUntil = 0;
    this.backoffMs = this.opts.baseMs;
  }

  private trip(): void {
    this.failures += 1;
    if (this.failures < this.opts.threshold) return;
    // Already open before this trial: back off further.
    if (this.failures > this.opts.threshold)
      this.backoffMs = Math.min(this.backoffMs * 2, this.opts.maxMs);
    this.openUntil = this.now() + this.backoffMs;
  }
}
