import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFixItBro } from '@fixitbro/mcp-server';
import { createLogger, loadConfig } from '@fixitbro/shared';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      srv.close(() => {
        resolve(port);
      });
    });
  });
}

/**
 * Starts FixItBro on a copy of broken-app, as an AI client would: collects console errors,
 * asks for a fix suggestion (so the diff view has data), then opens the dashboard.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-e2e-')));
  cpSync(new URL('../fixtures/broken-app/', import.meta.url), root, { recursive: true });
  const [port, corsPort, dashPort] = await Promise.all([freePort(), freePort(), freePort()]);
  const config = loadConfig({
    TARGET_URL: `http://127.0.0.1:${String(port)}/`,
    PROJECT_ROOT: root,
    DEV_COMMAND: `node server.js ${String(port)} ${String(corsPort)}`,
    DASHBOARD_PORT: String(dashPort),
    LOG_LEVEL: 'error',
  });
  const app = createFixItBro(config, createLogger({ level: 'error' }));
  await app.start();
  const consoleIssues = await app.session.collectBrowser({ reload: true, waitMs: 1500 });
  const typeError = consoleIssues.find((i) => i.title.includes("reading 'name'"));
  if (typeError !== undefined) await app.session.readForFix(typeError.id);
  process.env.DASHBOARD_URL = await app.dashboardUrl();
  return async () => {
    await app.close();
    rmSync(root, { recursive: true, force: true });
  };
}
