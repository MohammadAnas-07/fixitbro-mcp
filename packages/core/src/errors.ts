/** An error whose message is safe to show to the MCP client (short, no paths outside root, no stack). */
export class FixItBroError extends Error {
  override name = 'FixItBroError';
}

/** TARGET_URL did not answer (dev server down or still starting past the retry window). */
export class TargetUnreachableError extends FixItBroError {
  override name = 'TargetUnreachableError';
}

/** A fix was refused by a safety rule; nothing was written. */
export class FixRefusedError extends FixItBroError {
  override name = 'FixRefusedError';
}

/** Another fix operation is running (one at a time). HTTP 409. */
export class FixBusyError extends FixItBroError {
  override name = 'FixBusyError';
  constructor() {
    super('Another fix is running. Wait for it to finish.');
  }
}
