import { spawn } from 'node:child_process';
import type { Config, Logger } from '@fixitbro/shared';
import { findLiveDashboard } from './dashboard/handoff.js';
import { createFixItBro, type FixItBro } from './server.js';

export type Opener = (url: string) => void;

/** Opens a URL in the default browser. No shell: the URL is passed as one argument. */
export const openInBrowser: Opener = (url) => {
  const [program, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  const child = spawn(program, args, { stdio: 'ignore', detached: true });
  child.on('error', () => undefined); // No browser: the printed link still works.
  child.unref();
};

export interface DashboardCliResult {
  url: string;
  reused: boolean;
  /** Set when this call started FixItBro; close it to stop the dashboard. */
  app: FixItBro | null;
}

/**
 * `pnpm dashboard`: reuses the dashboard of a running FixItBro for this project, or starts one.
 * Same server, token and Host/Origin checks as get_dashboard_url.
 */
export async function runDashboardCli(
  config: Config,
  logger: Logger,
  open: Opener | null,
  print: (line: string) => void,
): Promise<DashboardCliResult> {
  const live = await findLiveDashboard(config.projectRoot);
  let app: FixItBro | null = null;
  let url = live;
  if (url === null) {
    app = createFixItBro(config, logger);
    await app.start();
    url = await app.dashboardUrl();
  }
  print(`FixItBro dashboard${live === null ? '' : ' (already running)'}: ${url}`);
  print('The link holds a one-session token. Do not share it.');
  open?.(url);
  return { url, reused: live !== null, app };
}
