import { startApp } from './app.js';

/**
 * Starts FixItBro on a copy of broken-app, as an AI client would: collects console errors,
 * asks for a fix suggestion (so the diff view has data), then opens the dashboard.
 * The Fix all spec starts its own instance, so its writes never touch this copy.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  const e2e = await startApp();
  const consoleIssues = await e2e.app.session.collectBrowser({ reload: true, waitMs: 1500 });
  const typeError = consoleIssues.find((i) => i.title.includes("reading 'name'"));
  if (typeError !== undefined) await e2e.app.session.readForFix(typeError.id);
  process.env.DASHBOARD_URL = e2e.url;
  return e2e.close;
}
