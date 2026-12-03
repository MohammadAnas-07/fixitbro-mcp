/** An error whose message is safe to show to the MCP client (short, no paths outside root, no stack). */
export class FixItBroError extends Error {
  override name = 'FixItBroError';
}

/** TARGET_URL did not answer (dev server down or still starting past the retry window). */
export class TargetUnreachableError extends FixItBroError {
  override name = 'TargetUnreachableError';
}
