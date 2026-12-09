import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

interface PromptDef {
  name: string;
  description: string;
  text: string;
}

/**
 * Server prompts. Claude Code lists them as /mcp__<server>__<name>, so with the server registered
 * as "fixitbro": /mcp__fixitbro__scan, /mcp__fixitbro__fix, /mcp__fixitbro__dashboard.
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
];

export function registerPrompts(server: McpServer): void {
  for (const p of PROMPTS) {
    server.registerPrompt(p.name, { description: p.description }, () => ({
      messages: [{ role: 'user', content: { type: 'text', text: p.text } }],
    }));
  }
}
