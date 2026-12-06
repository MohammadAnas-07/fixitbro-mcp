import { isLocalHostname, type Config, type Logger } from '@fixitbro/shared';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from 'playwright';
import { FixItBroError, TargetUnreachableError } from '../errors.js';
import { isExternalHttpUrl } from './external.js';
import { redactQuery } from '../collectors/network.js';
import { TargetBreaker } from './breaker.js';
import { resolveTarget, type Resolved } from './reach.js';

const LAUNCH_TIMEOUT = 30_000;
const NAV_TIMEOUT = 15_000;
const UNREACHABLE_RETRY_MS = 10_000;
const MAX_OFF_TARGET = 20;
// Chromium's per-context caches grow over long sessions (~1.3 GB after 100+ scans): start fresh.
const RECYCLE_EVERY = 25;
// Playwright errors when the tab crashed or the browser / CDP connection went away.
const GONE =
  /Target (?:page, context or browser )?(?:has been )?closed|Page crashed|Browser has been closed|browser has disconnected|Target crashed|frame was detached/i;
const ATTACH_LOST =
  'Lost the connection to Chrome at CDP_URL (Chrome closed or the tab crashed). Restart Chrome with --remote-debugging-port, then retry.';

export type DriverConfig = Pick<
  Config,
  'blockExternal' | 'browserMode' | 'cdpUrl' | 'headless' | 'targetUrl'
>;

/**
 * Owns one browser page pointed at TARGET_URL. `launch` starts Playwright Chromium;
 * `attach` connects over CDP to a local Chrome (CDP_URL is validated as local in config).
 */
export class BrowserDriver {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private ownsPage = false;
  private crashed = false;
  private loadsOnPage = 0;
  /** The configured URL, moved to the loopback address that answers (see probe()). */
  private activeUrl: string;
  private targetOrigin: string;
  private readonly breaker: TargetBreaker;
  private readonly navTimeoutMs: number;
  private readonly onRetry: () => void;
  private readonly recycleEvery: number;
  /** Non-local pages the tab navigated to. Recorded only, never scanned as the target. */
  readonly offTarget: string[] = [];

  constructor(
    private readonly config: DriverConfig,
    private readonly onSession: (cdp: CDPSession, page: Page) => Promise<void>,
    private readonly logger: Logger,
    opts: {
      breaker?: TargetBreaker;
      navTimeoutMs?: number;
      /** Called before a load is retried because the dev server is still starting. */
      onRetry?: () => void;
      /** Loads per page before its context is closed and a fresh one opened (launch mode). */
      recycleEvery?: number;
    } = {},
  ) {
    this.activeUrl = config.targetUrl;
    this.targetOrigin = new URL(config.targetUrl).origin;
    this.breaker =
      opts.breaker ?? new TargetBreaker({ threshold: 3, baseMs: 5_000, maxMs: 60_000 });
    this.navTimeoutMs = opts.navTimeoutMs ?? NAV_TIMEOUT;
    this.onRetry = opts.onRetry ?? (() => undefined);
    this.recycleEvery = opts.recycleEvery ?? RECYCLE_EVERY;
  }

  /** PID of the browser FixItBro launched (null in attach mode or before launch). For tests. */
  async browserPid(): Promise<number | null> {
    if (this.config.browserMode !== 'launch' || this.browser?.isConnected() !== true) return null;
    const cdp = await this.browser.newBrowserCDPSession();
    try {
      const info = (await cdp.send('SystemInfo.getProcessInfo')) as {
        processInfo: { type: string; id: number }[];
      };
      return info.processInfo.find((p) => p.type === 'browser')?.id ?? null;
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  }

  /**
   * Loads TARGET_URL fresh (reload when already there). Behind the target circuit breaker. A
   * crashed tab or browser is restarted once (launch mode); in attach mode it is a clear error.
   */
  async load(): Promise<void> {
    await this.probe();
    return this.breaker.run(async () => {
      await this.recycleIfDue();
      await this.loadOnce(true);
    });
  }

  /** The target URL on the address that last answered (TARGET_URL until one does). */
  get targetUrl(): string {
    return this.activeUrl;
  }

  /**
   * Finds the loopback address the dev server answers on (a server may listen on ::1 only, or
   * 127.0.0.1 only) and points the driver at it. An answer also closes the breaker immediately.
   */
  async probe(): Promise<Resolved> {
    const found = await resolveTarget(this.config.targetUrl);
    if (found.url !== null) {
      this.activeUrl = found.url;
      this.targetOrigin = new URL(found.url).origin;
      this.breaker.reset();
    }
    return found;
  }

  /** Launch mode: every `recycleEvery` loads, close the page's context so the next load starts fresh. */
  private async recycleIfDue(): Promise<void> {
    if (this.config.browserMode !== 'launch' || this.loadsOnPage < this.recycleEvery) return;
    const page = this.page;
    this.page = null;
    if (page !== null)
      await page
        .context()
        .close()
        .catch(() => undefined);
  }

  /** Drops the page (e.g. it hung); the next load opens a fresh one. */
  discardPage(): void {
    const page = this.page;
    this.page = null;
    if (page !== null && this.ownsPage) page.close().catch(() => undefined);
  }

  private async loadOnce(canRestart: boolean): Promise<void> {
    try {
      await this.navigate();
    } catch (error) {
      const text = error instanceof Error ? error.message : '';
      if (!GONE.test(text) && !this.crashed) throw error;
      this.logger.warn('browser tab or connection lost', { error });
      if (this.config.browserMode === 'attach') {
        this.page = null;
        this.browser = null;
        throw new FixItBroError(ATTACH_LOST);
      }
      if (!canRestart) throw new FixItBroError('The browser crashed again after a restart.');
      await this.restart();
      await this.loadOnce(false);
    }
  }

  private async restart(): Promise<void> {
    const browser = this.browser;
    this.page = null;
    this.browser = null;
    this.crashed = false;
    await browser?.close().catch(() => undefined);
  }

  private async navigate(): Promise<void> {
    const page = await this.ensurePage();
    this.loadsOnPage++;
    if (this.onTarget(page)) {
      await this.withReachability(() =>
        page.reload({ waitUntil: 'load', timeout: this.navTimeoutMs }),
      );
    } else {
      await this.withReachability(() =>
        page.goto(this.activeUrl, { waitUntil: 'load', timeout: this.navTimeoutMs }),
      );
    }
  }

  /** The loaded target page. Call after load(). */
  currentPage(): Page {
    if (this.page === null || this.page.isClosed())
      throw new FixItBroError('Browser page is not open.');
    return this.page;
  }

  /** True when the page is open on the target origin (so buffered events belong to it). */
  isOnTarget(): boolean {
    return this.page !== null && this.onTarget(this.page);
  }

  async close(): Promise<void> {
    const { browser, page } = this;
    this.browser = null;
    this.page = null;
    if (page !== null && this.ownsPage) await page.close().catch(() => undefined);
    // For attach this only disconnects; the user's Chrome keeps running.
    if (browser !== null) await browser.close();
  }

  private async ensurePage(): Promise<Page> {
    if (this.crashed) throw new FixItBroError('Target crashed');
    if (this.page !== null && !this.page.isClosed()) return this.page;
    const browser = await this.connect();
    const context =
      this.config.browserMode === 'attach'
        ? (browser.contexts()[0] ?? (await browser.newContext()))
        : await browser.newContext();
    if (this.config.blockExternal) {
      // Launch mode only (config rejects it for attach): the context is FixItBro's own.
      await context.route(
        (u) => isExternalHttpUrl(u.href),
        (route) => route.abort('blockedbyclient'),
      );
    }
    const page = await this.pickPage(context);
    page.on('crash', () => {
      this.logger.warn('browser tab crashed');
      // A late event from a tab already replaced must not mark the new one.
      if (this.page === page) this.crashed = true;
    });
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      const url = frame.url();
      if (!URL.canParse(url) || !/^https?:/.test(url)) return;
      if (!isLocalHostname(new URL(url).hostname) && this.offTarget.length < MAX_OFF_TARGET) {
        this.offTarget.push(redactQuery(url));
      }
    });
    const cdp = await context.newCDPSession(page);
    await this.onSession(cdp, page);
    await cdp.send('Runtime.enable');
    this.page = page;
    this.loadsOnPage = 0;
    return page;
  }

  private async pickPage(context: BrowserContext): Promise<Page> {
    if (this.config.browserMode === 'attach') {
      const existing = context.pages().find((p) => this.onTarget(p));
      if (existing !== undefined) return existing;
    }
    this.ownsPage = true;
    return context.newPage();
  }

  private async connect(): Promise<Browser> {
    if (this.browser?.isConnected() === true) return this.browser;
    if (this.browser !== null && this.config.browserMode === 'attach') {
      // The user's Chrome went away: say so instead of silently reconnecting to whatever runs now.
      this.browser = null;
      throw new FixItBroError(ATTACH_LOST);
    }
    try {
      this.browser =
        this.config.browserMode === 'attach' && this.config.cdpUrl !== null
          ? await chromium.connectOverCDP(this.config.cdpUrl, { timeout: LAUNCH_TIMEOUT })
          : await chromium.launch({ headless: this.config.headless, timeout: LAUNCH_TIMEOUT });
    } catch (error) {
      this.logger.error('browser start failed', { error });
      const text = error instanceof Error ? error.message : '';
      if (/Executable doesn't exist|playwright install/i.test(text)) {
        throw new FixItBroError(
          'Chromium is not installed. Run: pnpm exec playwright install chromium',
        );
      }
      throw new FixItBroError(
        this.config.browserMode === 'attach'
          ? 'Could not connect to Chrome at CDP_URL. Start Chrome with --remote-debugging-port.'
          : 'Could not start the browser. See the FixItBro log.',
      );
    }
    return this.browser;
  }

  private onTarget(page: Page): boolean {
    const url = page.url();
    return URL.canParse(url) && new URL(url).origin === this.targetOrigin;
  }

  /** Retries while the dev server is still starting, then fails with a clear message. */
  private async withReachability(navigate: () => Promise<unknown>): Promise<void> {
    const deadline = Date.now() + UNREACHABLE_RETRY_MS;
    for (;;) {
      try {
        await navigate();
        return;
      } catch (error) {
        const text = error instanceof Error ? error.message : '';
        // A crashed tab or lost browser is not the target's fault: let load() restart it.
        if (GONE.test(text) || this.crashed) throw error;
        if (/Timeout \d+ms exceeded/.test(text)) {
          this.logger.warn('target navigation timed out', { error });
          // The tab is still waiting on that load; the next goto would abort. Start fresh.
          this.discardPage();
          throw new TargetUnreachableError(
            `Target did not finish loading within ${String(Math.round(this.navTimeoutMs / 1000))}s (slow or stuck dev server).`,
          );
        }
        // After a refused load the tab sits on Chromium's error page; a goto racing it is interrupted.
        const refused =
          /ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE|interrupted by another navigation to "chrome-error:/.test(
            text,
          );
        const before = this.activeUrl;
        const found = refused ? await this.probe() : null;
        // The server answers on another address than the one just tried: retry there at once.
        if (this.activeUrl !== before) continue;
        if (!refused || Date.now() > deadline) {
          this.logger.warn('target navigation failed', { error });
          throw new TargetUnreachableError(
            found?.message || 'Target is not reachable at TARGET_URL. Is the dev server running?',
          );
        }
        await new Promise((r) => setTimeout(r, 300));
        this.onRetry();
      }
    }
  }
}
