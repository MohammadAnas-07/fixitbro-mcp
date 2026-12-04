#!/usr/bin/env node
import { ConfigError, createLogger, loadConfig } from '@fixitbro/shared';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { cleanStore, terminalAsk } from './clean.js';
import { createFixItBro } from './server.js';

// stdout is the MCP channel: everything else goes to stderr.
async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel });
  const app = createFixItBro(config, logger);
  await app.start();
  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error('shutdown failed', { error });
        process.exit(1);
      },
    );
  };
  // The MCP client closing our stdin is the normal way to stop; signals cover terminals.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, shutdown);
  process.stdin.on('end', shutdown);
  process.stdin.on('close', shutdown);
  await app.server.connect(new StdioServerTransport());
  logger.info('fixitbro mcp server ready', { target: config.targetUrl });
}

async function clean(): Promise<void> {
  const code = await cleanStore({
    // pnpm runs scripts from the repo root; INIT_CWD is where `pnpm clean` was typed.
    root: process.env.PROJECT_ROOT ?? process.env.INIT_CWD ?? process.cwd(),
    yes: process.argv.includes('--yes'),
    ask: terminalAsk(),
    out: (line) =>
      process.stderr.write(`${line}
`),
  });
  process.exit(code);
}

(process.argv[2] === 'clean' ? clean() : main()).catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof ConfigError ? error.message : 'FixItBro failed to start.'}\n`,
  );
  if (!(error instanceof ConfigError)) process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
