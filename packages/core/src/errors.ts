/** An error whose message is safe to show to the MCP client (short, no paths outside root, no stack). */
export class FixItBroError extends Error {
  override name = 'FixItBroError';
}
