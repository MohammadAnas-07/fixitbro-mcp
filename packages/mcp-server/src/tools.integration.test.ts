import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UNTRUSTED_LINE } from './compact.js';
import { parseRows, parseScan, startHarness, type Harness } from './test-helpers.js';

// Real Chromium against the broken fixture app (spawned through DEV_COMMAND).

/** Console rows: id | kind | xN | message | file:line */
const consoleRows = (text: string) =>
  parseRows(text).map(([id = '', kind = '', count = '', message = '', where = '']) => ({
    id,
    kind,
    count,
    message,
    where,
  }));
/** Network rows: id | METHOD path | status/cause | xN */
const networkRows = (text: string) =>
  parseRows(text).map(([id = '', call = '', status = '']) => ({
    id,
    path: call.split(' ').slice(1).join(' '),
    status,
  }));
interface FixOut {
  mapped: boolean;
  file: string;
  code: string;
  error: string;
  fix: { cause: string; diff: string | null; confidence: string };
}
interface CheckOut {
  checked: { id: string; result: 'fixed' | 'still broken' }[];
  new_issues: { id: string; title: string }[];
}

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});

afterAll(async () => {
  await h.close();
});

describe('MCP tools against the broken fixture app', () => {
  it('lists the tools, each with a description and a strict input schema', async () => {
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'apply_fix',
      'check_if_fixed',
      'fix_all',
      'get_console_errors',
      'get_dashboard_url',
      'get_finding',
      'get_fix_prompt',
      'get_network_errors',
      'get_server_logs',
      'preview_fix',
      'read_file_and_fix',
      'run_full_scan',
      'scan_assets',
      'scan_dependencies',
      'scan_security',
      'scan_seo',
      'undo_fix',
    ]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(20);
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }
  });

  it('get_console_errors finds the TypeError, the unhandled rejection and redacts the secret', async () => {
    const res = await h.call('get_console_errors', { reload: true, waitMs: 1500 });
    expect(res.isError).toBe(false);
    const out = consoleRows(res.text);
    expect(res.text.split('\n')[0]).toBe(UNTRUSTED_LINE);
    const typeError = out.find((i) => i.message.includes('TypeError'));
    expect(typeError).toMatchObject({ kind: 'uncaught_exception', where: 'app.js:5' });
    const rejection = out.find((i) => i.message.includes('Settings failed to load'));
    expect(rejection).toMatchObject({ kind: 'unhandled_rejection', where: 'app.js:14' });
    expect(out.find((i) => i.message.includes('Login failed'))).toMatchObject({
      kind: 'console_error',
      where: 'app.js:8',
    });
    expect(res.text).not.toContain('FAKE_API_KEY_EXAMPLE_123456');
    // Network echoes ("Failed to load resource", CORS) belong to get_network_errors.
    expect(res.text).not.toContain('Failed to load resource');
  });

  it('get_network_errors groups the 500, the 404 asset and the CORS block with hints', async () => {
    const { text } = await h.call('get_network_errors', { reload: true, waitMs: 1500 });
    const out = networkRows(text);
    const byPath = new Map(out.map((g) => [g.path, g]));
    expect(byPath.get('/api/data')?.status).toBe('500');
    expect(byPath.get('/missing-logo.png')?.status).toBe('404');
    const cors = out.find((g) => g.path.endsWith('/api/cors'));
    expect(cors?.status).toBe('cors');
    expect(text).toMatch(/^server_error: /m);
    expect(text).toMatch(/^cors: CORS\. Allow the origin/m);
  });

  it('get_server_logs returns recent lines and the server-side error mapped to server.js', async () => {
    const { text } = await h.call('get_server_logs', { lines: 20 });
    expect(text).toContain('source: dev_command');
    expect(text).toContain('broken-app listening');
    const db = consoleRows(text).find((e) => e.message.includes('Database connection failed'));
    expect(db?.where).toBe('server.js:17');
  });

  it('read_file_and_fix returns the numbered code window and an optional-chaining diff', async () => {
    const consoleOut = consoleRows((await h.call('get_console_errors', { waitMs: 0 })).text);
    const id = consoleOut.find((i) => i.message.includes('TypeError'))?.id ?? '';
    const out = (await h.call('read_file_and_fix', { issueId: id })).json as FixOut;
    expect(out).toMatchObject({ mapped: true, file: 'app.js' });
    expect(out.code).toMatch(/> +5 \| .*user\.profile\.name/);
    expect(out.error).toContain("reading 'name'");
    expect(out.fix.confidence).toBe('medium');
    expect(out.fix.diff).toContain(
      "+  document.querySelector('h1').textContent = user.profile?.name;",
    );
    // Kept on the issue so the dashboard can show the diff without reading files.
    expect(h.app.session.getIssue(id).suggestion?.diff).toBe(out.fix.diff);
  });

  it('read_file_and_fix says so when an issue has no source file', async () => {
    const net = networkRows((await h.call('get_network_errors', { waitMs: 0 })).text);
    const id = net.find((g) => g.path === '/api/data')?.id ?? '';
    const res = await h.call('read_file_and_fix', { issueId: id });
    expect(res.json).toMatchObject({ mapped: false });
  });

  it('check_if_fixed reports still broken, then fixed after the code change', async () => {
    const consoleOut = consoleRows((await h.call('get_console_errors', { waitMs: 0 })).text);
    const id = consoleOut.find((i) => i.message.includes('TypeError'))?.id ?? '';

    const before = (await h.call('check_if_fixed', { issueId: id })).json as CheckOut;
    expect(before.checked).toEqual([expect.objectContaining({ id, result: 'still broken' })]);

    const file = join(h.root, 'app.js');
    writeFileSync(
      file,
      readFileSync(file, 'utf8').replace('user.profile.name', 'user.profile?.name'),
    );
    const after = (await h.call('check_if_fixed', { issueId: id })).json as CheckOut;
    expect(after.checked).toEqual([expect.objectContaining({ id, result: 'fixed' })]);
    // The fix exposes nothing new: textContent = undefined is not an error.
    expect(after.new_issues).toEqual([]);
  });

  it('get_dashboard_url starts the dashboard once and returns one line with its tokened URL', async () => {
    const res = await h.call('get_dashboard_url');
    expect(res.text).not.toContain('\n');
    // The harness passes no opener, like --no-open or CI.
    expect(res.text).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]{43} Open this link\. Details are there\.$/,
    );
    const first = { url: res.text.split(' ')[0] ?? '' };
    const second = { url: (await h.call('get_dashboard_url')).text.split(' ')[0] };
    expect(second.url).toBe(first.url);
    // The token never reaches the log.
    const token = first.url.split('#token=')[1] ?? 'missing';
    expect(h.logLines.join(' ')).not.toContain(token);
    const state = await fetch(first.url.replace(/#.*/, 'api/state'), {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(state.status).toBe(200);
  });

  it('scan summaries stay under the token budget; detail full still returns everything', async () => {
    const BUDGET_TOKENS = 1500;
    for (const name of ['run_full_scan', 'scan_security', 'scan_seo', 'scan_assets']) {
      const res = await h.call(name);
      expect(res.isError, res.text).toBe(false);
      expect(res.text.split('\n')[0], name).toBe(UNTRUSTED_LINE);
      expect(res.text.length / 4, name).toBeLessThan(BUDGET_TOKENS);
      expect(parseScan(res.text).rows.length, name).toBeLessThanOrEqual(5);
    }
    const fixAll = await h.call('fix_all');
    expect(fixAll.text.length / 4, 'fix_all').toBeLessThan(BUDGET_TOKENS);
    const summary = parseScan((await h.call('scan_security')).text);
    const full = parseScan((await h.call('scan_security', { detail: 'full', limit: 50 })).text);
    expect(full.total).toBe(summary.total);
    expect(full.rows).toHaveLength(Math.min(full.total, 50));
    for (const row of full.rows) {
      expect(row.hint.length, row.title).toBeGreaterThan(0);
      expect(row.risk.length, row.title).toBeGreaterThan(0);
    }
    const page2 = parseScan((await h.call('scan_security', { limit: 2, offset: 2 })).text);
    expect(page2.rows.map((r) => r.id)).toEqual(full.rows.slice(2, 4).map((r) => r.id));

    const one = await h.call('get_finding', { id: full.rows[0]?.id });
    expect(one.text.split('\n')[0]).toBe(UNTRUSTED_LINE);
    expect(one.text).toContain(full.rows[0]?.id);
    expect(one.text).toMatch(/^risk: .+/m);
    expect(one.text).toMatch(/^evidence: .+/m);
  }, 60_000);

  it('browser and log lists are deduped and capped with a "more" hint', async () => {
    const all = consoleRows((await h.call('get_console_errors', { waitMs: 0 })).text);
    expect(new Set(all.map((r) => `${r.message}|${r.where}`)).size).toBe(all.length);
    const one = await h.call('get_console_errors', { waitMs: 0, limit: 1 });
    expect(consoleRows(one.text)).toHaveLength(1);
    expect(one.text).toContain(`${String(all.length - 1)} more, call again with limit.`);

    const logs = (await h.call('get_server_logs', { lines: 100, limit: 2 })).text;
    const lines = logs.split('\n');
    const start = lines.findIndex((l) => l.startsWith('lines: '));
    expect(lines[start]).toMatch(/^lines: 2 of \d+ distinct$/);
    for (const l of lines) expect(l.length).toBeLessThan(400);
  });

  it('get_fix_prompt builds one prompt from real findings; scans offer it in one line', async () => {
    const scanOut = (await h.call('scan_seo')).text;
    const scan = parseScan(scanOut);
    expect(scanOut.trimEnd().split('\n').at(-1)).toBe(
      'Need a ready prompt? get_fix_prompt kind=seo',
    );
    const res = await h.call('get_fix_prompt', { kind: 'seo' });
    expect(res.isError).toBeFalsy();
    expect(res.text).toContain(scan.rows[0]?.id);
    expect(res.text).toContain('preview_fix');
    expect(res.text).not.toMatch(/\{\{\w+\}\}/);
    expect(res.text.length).toBeLessThan(3600);

    const bad = await h.call('get_fix_prompt', { kind: 'nope' });
    expect(bad.isError).toBe(true);
  });

  it('offers scan, fix, dashboard and prompt prompts that call one tool', async () => {
    const { prompts } = await h.client.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(['dashboard', 'fix', 'prompt', 'scan']);
    const { messages } = await h.client.getPrompt({ name: 'prompt' });
    const promptText = messages
      .map((m) => (m.content.type === 'text' ? m.content.text : ''))
      .join('');
    expect(promptText).toMatch(
      /get_fix_prompt tool once with kind "(seo|ui_ux|security|performance|errors|system_design)"/,
    );
    const tools = { scan: 'run_full_scan', fix: 'fix_all', dashboard: 'get_dashboard_url' };
    for (const [name, tool] of Object.entries(tools)) {
      const { messages } = await h.client.getPrompt({ name });
      const text = messages.map((m) => (m.content.type === 'text' ? m.content.text : '')).join('');
      expect(text, name).toContain(tool);
      expect(text, name).toMatch(/at most 5 lines|one line/);
    }
  });

  it('publishes tool.called events without arguments', async () => {
    const seen: unknown[] = [];
    const off = h.app.session.bus.on('tool.called', (e) => seen.push(e));
    await h.call('get_server_logs');
    off();
    expect(seen).toEqual([
      expect.objectContaining({ tool: 'get_server_logs', status: 'started' }),
      expect.objectContaining({ tool: 'get_server_logs', status: 'ok' }),
    ]);
  });
});
