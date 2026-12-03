import { FixItBroError, Session } from '@fixitbro/core';
import { redact, type Config, type Logger } from '@fixitbro/shared';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { TOOLS } from './tools.js';

export const SERVER_VERSION = '0.0.0';
/** Hard cap on one tool response, in characters. */
export const MAX_OUTPUT_CHARS = 24_000;

export interface FixItBro {
  server: McpServer;
  session: Session;
  start: () => Promise<void>;
  close: () => Promise<void>;
}

/** Builds the MCP server around one session. Tool inputs are strict zod objects; outputs are redacted and capped. */
export function createFixItBro(config: Config, logger: Logger): FixItBro {
  const session = new Session(config, logger);
  const server = new McpServer(
    { name: 'fixitbro', version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  );
  const tools = new Map(TOOLS.map((t) => [t.name, t]));

  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: toInputSchema(t.input),
    })),
  }));

  server.server.setRequestHandler(
    CallToolRequestSchema,
    async (request): Promise<CallToolResult> => {
      const tool = tools.get(request.params.name);
      if (tool === undefined) return fail('Unknown tool.');
      const parsed = tool.input.safeParse(request.params.arguments ?? {});
      if (!parsed.success) return fail(`Invalid input: ${describeIssues(parsed.error)}`);
      try {
        const result = await tool.run(session, parsed.data);
        return { content: [{ type: 'text', text: render(result) }] };
      } catch (error) {
        if (error instanceof FixItBroError) return fail(error.message);
        logger.error('tool failed', { tool: tool.name, error });
        return fail('Tool failed. Details are in the FixItBro log.');
      }
    },
  );

  return {
    server,
    session,
    start: () => session.start(),
    close: async () => {
      await server.close();
      await session.close();
    },
  };
}

function toInputSchema(schema: z.ZodObject): { type: 'object'; [key: string]: unknown } {
  const json: Record<string, unknown> = { ...z.toJSONSchema(schema, { io: 'input' }) };
  delete json.$schema;
  return { ...json, type: 'object' };
}

function describeIssues(error: z.ZodError): string {
  const text = error.issues
    .map((i) => `${i.path.length > 0 ? `${i.path.join('.')}: ` : ''}${i.message}`)
    .join('; ');
  return redact(text).slice(0, 300);
}

function render(result: unknown): string {
  const text = redact(JSON.stringify(result));
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return JSON.stringify({
    truncated: true,
    note: 'Output too large; narrow the request.',
    preview: text.slice(0, MAX_OUTPUT_CHARS - 200),
  });
}

function fail(message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}
