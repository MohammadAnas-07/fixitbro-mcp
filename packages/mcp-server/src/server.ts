import { FixItBroError, Session, type SessionOptions } from '@fixitbro/core';
import { redact, type Config, type Logger } from '@fixitbro/shared';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { removeDashboardInfo, writeDashboardInfo } from './dashboard/handoff.js';
import { DashboardServer } from './dashboard/server.js';
import { FIX_TOOLS } from './fixTools.js';
import type { Opener } from './openBrowser.js';
import { registerPrompts } from './prompts.js';
import { TOOLS, type ToolContext } from './tools.js';
import { cleanText, UNTRUSTED_NOTE, untrusted } from './untrusted.js';

export const VERSION = '0.3.1';
/** Hard cap on one tool response, in characters. */
export const MAX_OUTPUT_CHARS = 24_000;

export interface FixItBro {
  server: McpServer;
  session: Session;
  start: () => Promise<void>;
  close: () => Promise<void>;
  /** Starts the dashboard on first call and returns its URL with the session token. */
  dashboardUrl: () => Promise<string>;
}

/** Builds the MCP server around one session. Tool inputs are strict zod objects; outputs are redacted and capped. */
export function createFixItBro(
  config: Config,
  logger: Logger,
  opts: SessionOptions = {},
  /** Opens the dashboard when get_dashboard_url is called; null or absent: never. */
  opener: Opener | null = null,
): FixItBro {
  const session = new Session(config, logger, opts);
  const server = new McpServer(
    { name: 'fixitbro', version: VERSION },
    { capabilities: { tools: {} } },
  );
  registerPrompts(server, session);
  const all = [...TOOLS, ...FIX_TOOLS];
  const tools = new Map(all.map((t) => [t.name, t]));
  let dashboard: Promise<DashboardServer> | null = null;
  const startDashboard = (): Promise<DashboardServer> => {
    dashboard ??= DashboardServer.start({ session, logger, port: config.dashboardPort })
      .then(async (dash) => {
        // Lets `pnpm dashboard` reuse this dashboard instead of starting a second one.
        await writeDashboardInfo(config.projectRoot, dash.url).catch((error: unknown) => {
          logger.warn('could not write dashboard handoff file', { error });
        });
        return dash;
      })
      .catch((error: unknown) => {
        dashboard = null;
        throw error;
      });
    return dashboard;
  };
  const ctx: ToolContext = {
    dashboardUrl: async () => (await startDashboard()).url,
    openUrl: (url) => {
      if (opener === null) return false;
      try {
        opener(url);
        return true;
      } catch {
        return false; // Opening must never fail the call.
      }
    },
    state: { confirmedApply: false, dashboardOpenedAt: 0 },
  };
  const toolEvent = (tool: string, status: 'started' | 'ok' | 'failed') => {
    session.bus.emit({ type: 'tool.called', tool, status, at: new Date().toISOString() });
  };

  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: all.map((t) => ({
      name: t.name,
      description: t.description + UNTRUSTED_NOTE,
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
      toolEvent(tool.name, 'started');
      try {
        const result = await tool.run(session, parsed.data, ctx);
        toolEvent(tool.name, 'ok');
        return { content: [{ type: 'text', text: render(result, tool.skipRedact !== true) }] };
      } catch (error) {
        toolEvent(tool.name, 'failed');
        if (error instanceof FixItBroError) return fail(error.message);
        logger.error('tool failed', { tool: tool.name, error });
        return fail('Tool failed. Details are in the FixItBro log.');
      }
    },
  );

  return {
    server,
    session,
    start: async () => {
      await session.start();
      if (config.dashboardAutostart) await startDashboard();
    },
    dashboardUrl: ctx.dashboardUrl,
    close: async () => {
      await server.close();
      if (dashboard !== null) {
        const dash = await dashboard;
        await removeDashboardInfo(config.projectRoot, dash.url);
        await dash.close();
      }
      await session.close();
    },
  };
}

function toInputSchema(schema: z.ZodObject): { type: 'object'; [key: string]: unknown } {
  const json: Record<string, unknown> = { ...z.toJSONSchema(schema, { io: 'input' }) };
  delete json.$schema;
  return { ...(slim(json) as Record<string, unknown>), type: 'object' };
}

/** Drops the long uuid regex: format "uuid" says the same and the server validates input anyway. */
function slim(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(slim);
  if (node === null || typeof node !== 'object') return node;
  const obj = node as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(obj)
      .filter(([k]) => !(k === 'pattern' && obj.format === 'uuid'))
      .map(([k, v]) => [k, slim(v)]),
  );
}

function describeIssues(error: z.ZodError): string {
  const text = error.issues
    .map((i) => `${i.path.length > 0 ? `${i.path.join('.')}: ` : ''}${i.message}`)
    .join('; ');
  return redact(text).slice(0, 300);
}

function render(result: unknown, redactOutput: boolean): string {
  const json = typeof result === 'string' ? result : JSON.stringify(result);
  const text = redactOutput ? redact(json) : json;
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return JSON.stringify({
    truncated: true,
    note: 'Output too large; narrow the request.',
    preview: untrusted(text, MAX_OUTPUT_CHARS - 200),
  });
}

/** Errors are JSON too; the message may echo input (a path), so hidden characters are stripped. */
function fail(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error: cleanText(redact(message), 500) }) }],
  };
}
