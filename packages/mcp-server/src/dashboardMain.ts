#!/usr/bin/env node
import { ConfigError, createLogger, loadConfig } from '@fixitbro/shared';
import { dashboardCommand } from './dashboardCli.js';

// `pnpm dashboard [--no-open]`: start or reuse the dashboard, print the link, open the browser.
async function main(): Promise<void> {
  const config = loadConfig();
  await dashboardCommand(
    config,
    createLogger({ level: config.logLevel }),
    process.argv.includes('--no-open'),
  );
}

main().catch((error: unknown) => {
  const known = error instanceof ConfigError;
  process.stderr.write(`${known ? error.message : 'FixItBro dashboard failed to start.'}\n`);
  if (!known) process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
