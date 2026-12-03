import { isLocalHostname, type Config, type Logger } from '@fixitbro/shared';
import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from 'playwright';
import { FixItBroError, TargetUnreachableError } from '../errors.js';
import { redactQuery } from '../collectors/network.js';

const LAUNCH_TIMEOUT = 30_000;
const NAV_TIMEOUT = 15_000;
const UNREACHABLE_RETRY_MS = 10_000;
const MAX_OFF_TARGET = 20;

export type DriverConfig = Pick<Config, 'browserMode' | 'cdpUrl' | 'headless' | 'targetUrl'>;

/**
 * Owns one browser page pointed at TARGET_URL. `launch` starts Playwright Chromium;
 * `attach` connects over CDP to a local Chrome (CDP_URL is validated as local in config).
 */
export class BrowserDriver {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private ownsPage = false;
  private readonly targetOrigin: string;
  /** Non-local pages the tab navigated to. Recorded only, never scanned as the target. */
  readonly offTarget: string[] = [];

  constructor(
    private readonly config: DriverConfig,
    private readonly onSession: (cdp: CDPSession, page: Page) => Promise<void>,
    private readonly logger: Logger,
  ) {
    this.targetOrigin = new URL(config.targetUrl).origin;
  }

  /** Loads TARGET_URL fresh (reload when already there). */
  async load(): Promise<void> {
    const page = await this.ensurePage();
    if (this.onTarget(page)) {
      await this.withReachability(() => page.reload({ waitUntil: 'load', timeout: NAV_TIMEOUT }));
    } else {
      await this.withReachability(() =>
        page.goto(this.config.targetUrl, { waitUntil: 'load', timeout: NAV_TIMEOUT }),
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
    if (this.page !== null && !this.page.isClosed()) return this.page;
    const browser = await this.connect();
    const context =
      this.config.browserMode === 'attach'
        ? (browser.contexts()[0] ?? (await browser.newContext()))
        : await browser.newContext();
    const page = await this.pickPage(context);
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
        const refused = /ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_EMPTY_RESPONSE/.test(text);
        if (!refused || Date.now() > deadline) {
          this.logger.warn('target navigation failed', { error });
          throw new TargetUnreachableError(
            'Target is not reachable at TARGET_URL. Is the dev server running?',
          );
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  }
}
