// Measures MCP output size (chars, approx tokens = chars / 4) per tool against the broken fixture app.
// Needs a build first (pnpm build). Usage: node scripts/measure-tokens.mjs [--json]
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const pkg = fileURLToPath(new URL('../packages/mcp-server/package.json', import.meta.url));
const need = createRequire(pkg);
const load = (id) => import(pathToFileURL(need.resolve(id)).href);
const { Client } = await load('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = await load('@modelcontextprotocol/sdk/client/stdio.js');

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

const fixture = fileURLToPath(new URL('../tests/fixtures/broken-app/', import.meta.url));
const root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-measure-')));
cpSync(fixture, root, { recursive: true });
const [port, corsPort] = [await freePort(), await freePort()];

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL('../packages/mcp-server/dist/cli.js', import.meta.url))],
  env: {
    ...process.env,
    CI: '1', // never open a browser while measuring
    TARGET_URL: `http://127.0.0.1:${port}/`,
    PROJECT_ROOT: root,
    DEV_COMMAND: `node server.js ${port} ${corsPort}`,
    LOG_LEVEL: 'error',
  },
  stderr: 'inherit',
});
const client = new Client({ name: 'fixitbro-measure', version: '0.0.0' });
const rows = [];
const textOf = (res) => res.content.map((c) => c.text ?? '').join('');
const idIn = (text) =>
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.exec(text)?.[0];

async function call(label, name, args = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = textOf(res);
  rows.push({ label, chars: text.length, tokens: Math.round(text.length / 4) });
  return text;
}

try {
  await client.connect(transport);
  const list = await client.listTools();
  const listChars = JSON.stringify(list).length;
  const dash = await call('get_dashboard_url', 'get_dashboard_url');
  void dash;
  await call('run_full_scan', 'run_full_scan');
  await call('scan_security', 'scan_security');
  await call('scan_seo', 'scan_seo');
  const con = await call('get_console_errors', 'get_console_errors', {
    reload: true,
    waitMs: 1500,
  });
  await call('get_network_errors', 'get_network_errors', { waitMs: 0 });
  await call('get_server_logs', 'get_server_logs');
  const id = idIn(con);
  if (id) await call('read_file_and_fix', 'read_file_and_fix', { issueId: id });
  // preview_fix needs an autofix issue: take the first one fix_all lists.
  const plan = await call('fix_all (dry run)', 'fix_all');
  const fixId = idIn(plan);
  if (fixId) await call('preview_fix', 'preview_fix', { issueId: fixId });
  if (id) await call('check_if_fixed', 'check_if_fixed', { issueId: id });

  if (process.argv.includes('--json')) {
    console.log(
      JSON.stringify({ toolsList: { chars: listChars, tokens: Math.round(listChars / 4) }, rows }),
    );
  } else {
    console.log(
      `tools/list: ${listChars} chars, ~${Math.round(listChars / 4)} tokens (${list.tools.length} tools)`,
    );
    for (const r of rows)
      console.log(
        `${r.label.padEnd(20)} ${String(r.chars).padStart(6)} chars  ~${String(r.tokens).padStart(5)} tokens`,
      );
  }
} finally {
  await client.close();
  rmSync(root, { recursive: true, force: true });
}
