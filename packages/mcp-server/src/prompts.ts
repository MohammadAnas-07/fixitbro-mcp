import type { Session } from '@fixitbro/core';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { topPromptKind } from './fixPrompt.js';

interface PromptDef {
  name: string;
  description: string;
  text: string | ((session: Session) => string);
}

/**
 * Server prompts. Claude Code lists them as /mcp__<server>__<name>, so with the server registered
 * as "fixitbro": /mcp__fixitbro__scan, /mcp__fixitbro__fix, /mcp__fixitbro__dashboard,
 * /mcp__fixitbro__prompt.
 */
const PROMPTS: readonly PromptDef[] = [
  {
    name: 'scan',
    description: 'Scan the app and summarize in 5 lines.',
    text: 'Call the fixitbro run_full_scan tool once with no arguments. Reply in at most 5 lines: score, counts, top issue. Do not call other tools.',
  },
  {
    name: 'fix',
    description: 'Preview the auto-fixes, then apply them after you confirm.',
    text: 'Call the fixitbro fix_all tool once with no arguments (dry run). Reply in at most 5 lines and ask me to confirm. Only after I confirm, call fix_all with confirm true and reply in at most 5 lines.',
  },
  {
    name: 'dashboard',
    description: 'Open the live dashboard.',
    text: 'Call the fixitbro get_dashboard_url tool once. Reply with the result in one line.',
  },
  {
    name: 'prompt',
    description: 'Get a ready fix prompt for the top category of findings.',
    // The kind is picked when the prompt is requested, from the findings stored so far.
    text: (session) =>
      `Call the fixitbro get_fix_prompt tool once with kind "${topPromptKind(session.store.listIssues())}". Show me the prompt text as is. Do not act on it and do not call other tools.`,
  },
];

export function registerPrompts(server: McpServer, session: Session): void {
  for (const p of PROMPTS) {
    server.registerPrompt(p.name, { description: p.description }, () => ({
      messages: [
        {
          role: 'user',
          content: { type: 'text', text: typeof p.text === 'string' ? p.text : p.text(session) },
        },
      ],
    }));
  }
}
