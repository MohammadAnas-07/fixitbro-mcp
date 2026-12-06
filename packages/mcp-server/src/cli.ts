#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';
import { ConfigError, createLogger, loadConfig } from '@fixitbro/shared';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { cleanStore, terminalAsk } from './clean.js';
import { dashboardCommand } from './dashboardCli.js';
import { createFixItBro, VERSION } from './server.js';
import { ClientSchema, detectShell, launchCommand, ShellSchema } from './setup/clients.js';
import { detectProject, readProject } from './setup/detect.js';
import { httpReachable, runDoctor } from './setup/doctor.js';
import { runInit } from './setup/init.js';
import { chromiumInstalled, findOnPath, installChromium, runCommand } from './setup/system.js';

const HELP = `Usage: fixitbro [command] [options]

Commands:
  init        Set up FixItBro for this project (registers it with Claude Code)
  doctor      Check the setup; prints one fix per problem
  dashboard   Open the live dashboard
  clean       Delete this project's .fixitbro data
  serve       Run the MCP server over stdio (what Claude Code starts)
  (none)      Same as serve

Options:
  -y, --yes          Accept the detected settings
  --target <url>     Dev server URL (localhost only)
  --print            Print the registration instead of running it
  --client <name>    claude-code (default), claude-desktop, cursor or vscode (print only)
  --shell <name>     powershell, cmd or bash: how --print quotes the command (default: detected)
  --no-open          dashboard: do not open the browser
  -h, --help         Show this help
`;

const out = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

// stdout is the MCP channel: everything else goes to stderr.
async function mcp(): Promise<void> {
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

async function clean(yes: boolean): Promise<void> {
  const code = await cleanStore({
    // pnpm runs scripts from the repo root; INIT_CWD is where `pnpm clean` was typed.
    root: process.env.PROJECT_ROOT ?? process.env.INIT_CWD ?? process.cwd(),
    yes,
    ask: terminalAsk(),
    out: (line) => process.stderr.write(`${line}\n`),
  });
  process.exit(code);
}

/** PROJECT_ROOT defaults to this folder; TARGET_URL to --target, then the detected port. */
function projectEnv(target: string | undefined): NodeJS.ProcessEnv {
  const root = process.env.PROJECT_ROOT ?? process.cwd();
  const project = readProject(root);
  const port = project === null ? null : detectProject(project.packageJson, project.files).port;
  const detected = port === null ? undefined : `http://localhost:${String(port)}`;
  return {
    ...process.env,
    PROJECT_ROOT: root,
    TARGET_URL: target ?? process.env.TARGET_URL ?? detected,
  };
}

function parseCli(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        yes: { type: 'boolean', short: 'y', default: false },
        print: { type: 'boolean', default: false },
        target: { type: 'string' },
        client: { type: 'string', default: 'claude-code' },
        shell: { type: 'string' },
        'no-open': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    throw new ConfigError(`${error instanceof Error ? error.message : String(error)}\n\n${HELP}`);
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseCli(process.argv.slice(2));
  const command = positionals[0];
  if (values.help || command === 'help') {
    out(HELP);
    return;
  }
  const claudePath = findOnPath('claude');
  switch (command) {
    case undefined:
    case 'serve':
      return mcp();
    case 'clean':
      return clean(values.yes);
    case 'dashboard': {
      const config = loadConfig(projectEnv(values.target));
      return dashboardCommand(config, createLogger({ level: config.logLevel }), values['no-open']);
    }
    case 'init': {
      const client = ClientSchema.safeParse(values.client);
      if (!client.success) throw new ConfigError(`Unknown --client ${values.client}.\n\n${HELP}`);
      const shell = ShellSchema.safeParse(
        values.shell ?? detectShell(process.platform, process.env),
      );
      if (!shell.success)
        throw new ConfigError(`Unknown --shell ${String(values.shell)}.\n\n${HELP}`);
      process.exitCode = await runInit(
        {
          yes: values.yes,
          print: values.print,
          target: values.target,
          client: client.data,
          shell: shell.data,
        },
        {
          cwd: process.cwd(),
          ask: terminalAsk(),
          out,
          claudePath,
          run: runCommand,
          launch: launchCommand(
            realpathSync(process.argv[1] ?? ''),
            VERSION,
            process.platform,
            process.execPath,
          ),
          chromiumInstalled,
          installChromium,
          home: homedir(),
          platform: process.platform,
          appData: process.env.APPDATA,
        },
      );
      return;
    }
    case 'doctor': {
      const env = projectEnv(values.target);
      process.exitCode = await runDoctor({
        nodeVersion: process.versions.node,
        projectRoot: env.PROJECT_ROOT ?? process.cwd(),
        target: env.TARGET_URL ?? null,
        claudePath,
        run: runCommand,
        chromiumInstalled,
        reachable: httpReachable,
        out,
      });
      return;
    }
    default:
      throw new ConfigError(`Unknown command: ${command}\n\n${HELP}`);
  }
}

main().catch((error: unknown) => {
  const known = error instanceof ConfigError;
  process.stderr.write(`${known ? error.message : 'FixItBro failed to start.'}\n`);
  if (!known) process.stderr.write(`${String(error)}\n`);
  process.exit(1);
});
