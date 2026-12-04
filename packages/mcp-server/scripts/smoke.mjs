// Real stdio smoke test: spawns the built server against a copy of the broken fixture app,
// lists the tools and calls each one. Prints one line per tool; exits non-zero on failure.
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const fixture = fileURLToPath(new URL('../../../tests/fixtures/broken-app/', import.meta.url));
const root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-smoke-')));
cpSync(fixture, root, { recursive: true });
const [port, corsPort] = [await freePort(), await freePort()];

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../dist/cli.js', import.meta.url))],
  env: {
    ...process.env,
    TARGET_URL: `http://127.0.0.1:${port}/`,
    PROJECT_ROOT: root,
    DEV_COMMAND: `node server.js ${port} ${corsPort}`,
    LOG_LEVEL: 'warn',
  },
  stderr: 'inherit',
});
const client = new Client({ name: 'fixitbro-smoke', version: '0.0.0' });

async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content.map((c) => c.text ?? '').join('');
  if (res.isError) throw new Error(`${name} returned an error: ${text}`);
  if (text.includes('FAKE_API_KEY_EXAMPLE_123456')) throw new Error(`${name} leaked a secret`);
  return { text, json: JSON.parse(text) };
}

/** Page, URL and log text comes wrapped as {untrusted: true, text}. */
const t = (v) => (v !== null && typeof v === 'object' && v.untrusted === true ? v.text : v);

function check(name, ok, summary) {
  if (!ok) throw new Error(`${name}: unexpected result: ${summary}`);
  console.log(`${name}: ${summary}`);
}

let failed = false;
try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  check('tools/list', tools.length === 15, tools.map((t) => t.name).join(', '));

  const con = (await call('get_console_errors', { reload: true, waitMs: 1500 })).json;
  const typeError = con.issues.find((i) => t(i.message).includes('TypeError'));
  check(
    'get_console_errors',
    t(typeError?.file) === 'app.js' && typeError.line === 5,
    con.issues.map((i) => `${i.kind} ${t(i.file)}:${i.line} "${t(i.message)}"`).join(' | '),
  );

  const net = (await call('get_network_errors', { waitMs: 0 })).json;
  const api = net.groups.find((g) => t(g.path) === '/api/data');
  check(
    'get_network_errors',
    api?.calls[0]?.status === 500,
    net.groups.map((g) => `${t(g.path)} ${g.calls[0].status ?? g.calls[0].cause}`).join(' | '),
  );

  const logs = (await call('get_server_logs', { lines: 10 })).json;
  const dbError = logs.errors.find((e) => t(e.message).includes('Database connection failed'));
  check(
    'get_server_logs',
    t(dbError?.file) === 'server.js',
    `${logs.lines.length} lines; ${logs.errors.map((e) => `${t(e.file)}:${e.line} "${t(e.message)}"`).join(' | ')}`,
  );

  const fix = (await call('read_file_and_fix', { issueId: typeError.id })).json;
  check(
    'read_file_and_fix',
    fix.mapped && t(fix.fix.diff)?.includes('user.profile?.name'),
    `${t(fix.file)}:${fix.line} ${fix.fix.confidence} ${t(fix.fix.diff)?.split('\n').at(-1)}`,
  );

  const unmapped = (await call('read_file_and_fix', { issueId: api.calls[0].id })).json;
  check('read_file_and_fix (network)', unmapped.mapped === false, `mapped=${unmapped.mapped}`);

  const recheck = (await call('check_if_fixed', { issueId: typeError.id })).json;
  check(
    'check_if_fixed',
    recheck.checked[0]?.result === 'still broken',
    `${recheck.checked[0]?.result}; new=${recheck.new_issues.length}`,
  );

  // Scanners: one full scan (dependency audit is opt-in and never runs here).
  const full = (await call('run_full_scan')).json;
  const critical = full.by_severity.find((s) => s.severity === 'critical')?.count ?? 0;
  check(
    'run_full_scan',
    critical > 0 && full.top.length === 10,
    `${full.total} issues, ${critical} critical, ${full.duration_ms} ms`,
  );
  // Fix tools: dry run only, so the smoke never writes to the fixture copy.
  const plan = (await call('fix_all')).json;
  check(
    'fix_all (dry run)',
    plan?.dry_run === true && plan.files_to_change.length > 0,
    `${plan?.files_to_change?.length ?? '?'} files would change`,
  );
  const deps = (await call('scan_dependencies')).json;
  const notes = (deps.notes ?? []).map(t);
  check('scan_dependencies', /skipped, opt-in/.test(notes.join(' ')), notes[0]);

  // The dashboard runs in the same process as MCP stdio: the calls after it prove stdout stays clean.
  const dash = await call('get_dashboard_url');
  const url = dash.json?.url ?? '';
  check(
    'get_dashboard_url',
    /^http:\/\/127\.0\.0\.1:\d+\/#token=[\w-]{43}$/.test(url),
    url.replace(/#token=.*/, '#token=<hidden>'),
  );
  const res = await fetch(url.replace(/#.*/, 'api/state'), {
    headers: { authorization: `Bearer ${url.split('#token=')[1] ?? ''}` },
  });
  check('dashboard /api/state', res.status === 200, `HTTP ${String(res.status)}`);
  const again = await call('get_dashboard_url');
  check('get_dashboard_url reuse', again.json?.url === url, 'same URL');
  console.log('smoke ok');
} catch (error) {
  failed = true;
  console.error('smoke failed:', error);
} finally {
  await client.close();
  rmSync(root, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
