#!/usr/bin/env node
import { ConfigError, createLogger, loadConfig } from '@fixitbro/shared';
import { openInBrowser, runDashboardCli } from './dashboardCli.js';

// `pnpm dashboard [--no-open]`: start or reuse the dashboard, print the link, open the browser.
async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel });
  const noOpen = process.argv.includes('--no-open');
  const { app } = await runDashboardCli(config, logger, noOpen ? null : openInBrowser, (line) => {
    process.stdout.write(`${line}\n`);
  });
  if (app === null) return;
  process.stdout.write('Press Ctrl+C to stop.\n');
  const stop = (): void => {
    app.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof ConfigError ? error.message : 'FixItBro dashboard failed to start.'}\n`,
  );
  if (!(error instanceof ConfigError)) process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
