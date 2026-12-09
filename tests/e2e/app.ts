import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createFixItBro, type FixItBro } from '@fixitbro/mcp-server';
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

export interface E2eApp {
  app: FixItBro;
  root: string;
  url: string;
  close: () => Promise<void>;
}

/** FixItBro on its own copy of broken-app (never the repo fixture), dashboard started. */
export async function startApp(): Promise<E2eApp> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'fixitbro-e2e-')));
  // Skip a local .fixitbro/ store (left by a manual scan of the fixture): its issues would make
  // every scan result an update, so nothing would be announced as new.
  cpSync(new URL('../fixtures/broken-app/', import.meta.url), root, {
    recursive: true,
    filter: (src) => basename(src) !== '.fixitbro',
  });
  const [port, corsPort, dashPort] = await Promise.all([freePort(), freePort(), freePort()]);
  const config = loadConfig({
    TARGET_URL: `http://127.0.0.1:${String(port)}/`,
    PROJECT_ROOT: root,
    DEV_COMMAND: `node server.js ${String(port)} ${String(corsPort)}`,
    DASHBOARD_PORT: String(dashPort),
    HMR_SETTLE_MS: '0',
    LOG_LEVEL: 'error',
  });
  const app = createFixItBro(config, createLogger({ level: 'error' }));
  await app.start();
  const url = await app.dashboardUrl();
  return {
    app,
    root,
    url,
    close: async () => {
      await app.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/**
 * startApp, then act as an AI client would: collect console errors and ask for a fix suggestion
 * (so the diff view has data). Each spec file and theme project gets its own fresh instance.
 */
export async function startSeededApp(): Promise<E2eApp> {
  const e2e = await startApp();
  const consoleIssues = await e2e.app.session.collectBrowser({ reload: true, waitMs: 1500 });
  const typeError = consoleIssues.find((i) => i.title.includes("reading 'name'"));
  if (typeError !== undefined) await e2e.app.session.readForFix(typeError.id);
  return e2e;
}
