import { FixItBroError } from './errors.js';

export class StepTimeoutError extends FixItBroError {
  override name = 'StepTimeoutError';
}

/**
 * Rejects with StepTimeoutError when `work` takes longer than `ms`. The work itself is not
 * cancelled: `onTimeout` should discard whatever it holds (e.g. a hung page).
 */
export async function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  what: string,
  onTimeout: () => void = () => undefined,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout();
      reject(new StepTimeoutError(`${what} timed out after ${String(Math.round(ms / 1000))}s.`));
    }, ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
    // The losing promise may still reject later; keep that from becoming unhandled.
    work.catch(() => undefined);
  }
}
