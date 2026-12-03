// Real stdio smoke test: spawns the built server against a copy of the broken fixture app,
// lists the tools and calls get_console_errors. Exits non-zero on failure.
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
let failed = false;
try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  console.log(`tools: ${tools.map((t) => t.name).join(', ')}`);
  const res = await client.callTool({
    name: 'get_console_errors',
    arguments: { reload: true, waitMs: 1500 },
  });
  const text = res.content.map((c) => c.text ?? '').join('');
  console.log(`get_console_errors: ${text}`);
  const out = JSON.parse(text);
  const typeError = out.issues.find((i) => i.message.includes('TypeError'));
  if (
    tools.length !== 6 ||
    typeError?.file !== 'app.js' ||
    text.includes('FAKE_API_KEY_EXAMPLE_123456')
  ) {
    throw new Error('unexpected smoke result');
  }
  console.log('smoke ok');
} catch (error) {
  failed = true;
  console.error('smoke failed:', error);
} finally {
  await client.close();
  rmSync(root, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
