// Packs the fixitbro tarball, installs it in a temp folder outside the repo and checks that it
// runs: --help, init --print --yes, and the MCP server (started from init's own JSON) lists tools.
// Needs `pnpm build` first (it also bundles).
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import spawn from 'cross-spawn';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
// Outside the repo, so the repo's node_modules cannot hide a missing dependency.
const work = realpathSync.native(mkdtempSync(join(tmpdir(), 'fixitbro-pack-')));

function npm(args, cwd) {
  // cross-spawn handles the npm.cmd shim on Windows without a shell.
  const res = spawn.sync('npm', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (res.status !== 0) throw new Error(`npm ${args[0]} failed (${String(res.status)})`);
  return res.stdout;
}

function check(ok, message) {
  if (!ok) throw new Error(message);
  console.log(`ok  ${message}`);
}

try {
  // Lifecycle output (e.g. the git-hooks installer) can precede the JSON on stdout.
  const packOut = npm(['pack', '--json', '--ignore-scripts', '--pack-destination', work], repo);
  const [packed] = JSON.parse(packOut.slice(packOut.search(/^\[\s*$/m)));
  const files = packed.files.map((f) => f.path);
  check(
    files.includes('dist/fixitbro.js') && files.includes('dist/ui/index.html'),
    'tarball has the bundle and dashboard',
  );
  const extra = files.filter((f) => /\.map$|\.test\.|(^|\/)(src|tests|fixtures)\//.test(f));
  check(
    extra.length === 0,
    `no source maps, tests, fixtures or sources (${extra.join(', ') || 'none'})`,
  );

  // The packed bundle must carry the current SEO thresholds (guards against a stale dist).
  const unpacked = join(work, 'unpacked');
  mkdirSync(unpacked);
  // Relative names with cwd: a drive-letter path makes some tar builds look for a remote host.
  const tar = spawn.sync('tar', ['-xzf', `../${packed.filename}`], {
    cwd: unpacked,
    stdio: 'inherit',
  });
  if (tar.status !== 0) throw new Error('tar extract failed');
  const bundle = readFileSync(join(unpacked, 'package', 'dist', 'fixitbro.js'), 'utf8');
  check(
    bundle.includes('aim for 20-70') && bundle.includes('aim for 50-165'),
    'tarball bundle has the current SEO thresholds (aim for 20-70, 50-165)',
  );

  const app = join(work, 'app');
  mkdirSync(app);
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({ name: 'demo', private: true, scripts: { dev: 'vite --port 5199' } }),
  );
  npm(['install', '--no-audit', '--no-fund', '--ignore-scripts', join(work, packed.filename)], app);
  const bin = join(app, 'node_modules', 'fixitbro', 'dist', 'fixitbro.js');

  const help = execFileSync(process.execPath, [bin, '--help'], { cwd: app, encoding: 'utf8' });
  check(help.includes('init') && help.includes('doctor'), 'fixitbro --help');

  const printed = execFileSync(process.execPath, [bin, 'init', '--print', '--yes'], {
    cwd: app,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const jsonLine = printed.split(/\r?\n/).find((l) => l.startsWith('JSON: '));
  check(jsonLine !== undefined, 'init --print --yes prints the registration');
  const entry = JSON.parse(jsonLine.slice('JSON: '.length));
  check(
    entry.env.TARGET_URL === 'http://localhost:5199',
    `detected target ${entry.env.TARGET_URL}`,
  );

  // Start the server exactly as Claude Code would from that JSON.
  const client = new Client({ name: 'pack-smoke', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: entry.command,
      args: entry.args,
      env: { ...process.env, ...entry.env },
      cwd: app,
      stderr: 'pipe',
    }),
  );
  const { tools } = await client.listTools();
  await client.close();
  check(
    tools.some((t) => t.name === 'run_full_scan'),
    `MCP server lists ${tools.length} tools`,
  );
  const pkg = JSON.parse(
    readFileSync(join(app, 'node_modules', 'fixitbro', 'package.json'), 'utf8'),
  );
  console.log(`pack smoke passed (fixitbro ${pkg.version})`);
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5 });
}
