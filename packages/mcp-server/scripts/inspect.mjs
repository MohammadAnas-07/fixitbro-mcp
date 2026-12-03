// Runs the built FixItBro MCP server inside the MCP Inspector (web UI).
// Config comes from the environment or a .env file in the current directory.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const KEYS = [
  'TARGET_URL',
  'PROJECT_ROOT',
  'LOG_LEVEL',
  'BROWSER_MODE',
  'CDP_URL',
  'HEADLESS',
  'DEV_COMMAND',
  'LOG_FILE',
  'PORT',
  'DASHBOARD_PORT',
  'ALLOW_NETWORK_AUDIT',
];

if (existsSync('.env')) process.loadEnvFile('.env');
const require = createRequire(import.meta.url);
const inspector = require.resolve('@modelcontextprotocol/inspector/cli/build/cli.js');
const server = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const envArgs = KEYS.filter((k) => process.env[k] !== undefined).flatMap((k) => [
  '-e',
  `${k}=${process.env[k]}`,
]);

const child = spawn(process.execPath, [inspector, ...envArgs, process.execPath, server], {
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 0));
