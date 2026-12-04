import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './test-helpers.js';

// Real Chromium against the broken fixture app (spawned through DEV_COMMAND).

interface ConsoleOut {
  total: number;
  issues: { id: string; kind: string; message: string; file: string | null; line: number | null }[];
}
interface NetworkOut {
  total: number;
  groups: {
    path: string;
    hint: string;
    calls: { id: string; status: number | null; cause: string }[];
  }[];
}
interface LogsOut {
  source: string;
  lines: string[];
  errors: { id: string; kind: string; message: string; file: string | null; line: number | null }[];
}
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
    const out = res.json as ConsoleOut;
    const typeError = out.issues.find((i) => i.message.includes('TypeError'));
    expect(typeError).toMatchObject({ kind: 'uncaught_exception', file: 'app.js', line: 5 });
    const rejection = out.issues.find((i) => i.message.includes('Settings failed to load'));
    expect(rejection).toMatchObject({ kind: 'unhandled_rejection', file: 'app.js', line: 14 });
    expect(out.issues.find((i) => i.message.includes('Login failed'))).toMatchObject({
      kind: 'console_error',
      line: 8,
    });
    expect(res.text).not.toContain('FAKE_API_KEY_EXAMPLE_123456');
    // Network echoes ("Failed to load resource", CORS) belong to get_network_errors.
    expect(res.text).not.toContain('Failed to load resource');
  });

  it('get_network_errors groups the 500, the 404 asset and the CORS block with hints', async () => {
    const out = (await h.call('get_network_errors', { reload: true, waitMs: 1500 }))
      .json as NetworkOut;
    const byPath = new Map(out.groups.map((g) => [g.path, g]));
    expect(byPath.get('/api/data')?.calls[0]).toMatchObject({ status: 500, cause: 'server_error' });
    expect(byPath.get('/missing-logo.png')?.calls[0]).toMatchObject({
      status: 404,
      cause: 'not_found',
    });
    const cors = out.groups.find((g) => g.path.endsWith('/api/cors'));
    expect(cors?.calls[0]?.cause).toBe('cors');
    expect(cors?.hint).toMatch(/Access-Control-Allow-Origin/);
  });

  it('get_server_logs returns recent lines and the server-side error mapped to server.js', async () => {
    const out = (await h.call('get_server_logs', { lines: 20 })).json as LogsOut;
    expect(out.source).toBe('dev_command');
    expect(out.lines.length).toBeLessThanOrEqual(20);
    expect(out.lines.join('\n')).toContain('broken-app listening');
    expect(out.errors.find((e) => e.message.includes('Database connection failed'))).toMatchObject({
      file: 'server.js',
      line: 17,
    });
  });

  it('read_file_and_fix returns the numbered code window and an optional-chaining diff', async () => {
    const consoleOut = (await h.call('get_console_errors', { reload: false, waitMs: 0 }))
      .json as ConsoleOut;
    const id = consoleOut.issues.find((i) => i.message.includes('TypeError'))?.id ?? '';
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
    const net = (await h.call('get_network_errors', { reload: false, waitMs: 0 }))
      .json as NetworkOut;
    const id = net.groups.find((g) => g.path === '/api/data')?.calls[0]?.id ?? '';
    const res = await h.call('read_file_and_fix', { issueId: id });
    expect(res.json).toMatchObject({ mapped: false });
  });

  it('check_if_fixed reports still broken, then fixed after the code change', async () => {
    const consoleOut = (await h.call('get_console_errors', { reload: false, waitMs: 0 }))
      .json as ConsoleOut;
    const id = consoleOut.issues.find((i) => i.message.includes('TypeError'))?.id ?? '';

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

  it('get_dashboard_url starts the dashboard once and returns its tokened URL', async () => {
    const first = (await h.call('get_dashboard_url')).json as { url: string };
    expect(first.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]{43}$/);
    const second = (await h.call('get_dashboard_url')).json as { url: string };
    expect(second.url).toBe(first.url);
    // The token never reaches the log.
    const token = first.url.split('#token=')[1] ?? 'missing';
    expect(h.logLines.join(' ')).not.toContain(token);
    const state = await fetch(first.url.replace(/#.*/, 'api/state'), {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(state.status).toBe(200);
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
